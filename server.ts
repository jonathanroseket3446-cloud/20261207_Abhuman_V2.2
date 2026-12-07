import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Client as SshClient } from 'ssh2';
import { createServer as createViteServer } from 'vite';
import {
  assertSafeIdentifier,
  assertSafeRemotePath,
  bashQuote,
  generateBatchDispatcherScript,
  generatePipelineScriptForModality,
  generateTargetPipelineEnv,
} from './src/server/scriptTemplates';
import {
  AntibodyType,
  BatchJobStatus,
  StageCheckpoint,
  TargetJobStatus,
  TargetPipelineParams,
  ToolchainSettings,
} from './src/types';
import { getWordMediaAsset, parseDocxBuffer } from './src/server/docxParser';

const app = express();
const PORT = 3000;
const serverDir = path.dirname(fileURLToPath(import.meta.url));

app.use(express.json({ limit: '200mb' }));

interface SshConfig {
  sshHost: string;
  sshPort: number;
  sshUser: string;
  sshPass: string;
}

let globalSshConfig: SshConfig | null = null;

async function withSSH<T>(callback: (ssh: SshClient) => Promise<T>): Promise<T> {
  if (!globalSshConfig) {
    throw new Error('SSH Client is not connected. Please connect in Settings first.');
  }
  const ssh = new SshClient();
  try {
    await new Promise<void>((resolve, reject) => {
      ssh
        .on('ready', () => resolve())
        .on('error', (err) => reject(err))
        .connect({
          host: globalSshConfig!.sshHost,
          port: globalSshConfig!.sshPort || 22,
          username: globalSshConfig!.sshUser,
          password: globalSshConfig!.sshPass,
          readyTimeout: 15000,
          keepaliveInterval: 15000,
          keepaliveCountMax: 3,
        });
    });
    return await callback(ssh);
  } finally {
    try {
      ssh.end();
    } catch {
      // ignore
    }
    try {
      ssh.destroy();
    } catch {
      // ignore
    }
  }
}

function execSSH(
  ssh: SshClient,
  command: string,
  stdinContent?: string | Buffer,
  timeoutMs = 90000
): Promise<{ out: string; errOut: string; code: number }> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (err: Error | null, res?: { out: string; errOut: string; code: number }) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (err) reject(err);
      else resolve(res!);
    };

    ssh.exec(command, (err, stream) => {
      if (err) return finish(err);
      let out = '';
      let errOut = '';

      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          try {
            stream.close();
          } catch {
            // ignore
          }
          finish(new Error(`SSH 命令执行超时 (${Math.round(timeoutMs / 1000)}s)`));
        }, timeoutMs);
      }

      stream.on('data', (chunk: Buffer) => {
        out += chunk.toString('utf8');
      });
      stream.stderr.on('data', (chunk: Buffer) => {
        errOut += chunk.toString('utf8');
      });
      stream.on('close', (code: number | null) => {
        finish(null, { out, errOut, code: code ?? 0 });
      });
      stream.on('error', (streamErr: Error) => finish(streamErr));
      if (stdinContent !== undefined) {
        stream.end(stdinContent);
      }
    });
  });
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// ==================== Adaptive SFTP / Chunked-Base64 Transport Manager ====================
// Auto-detects SFTP support on an isolated probe connection and caches per SSH endpoint so
// bastions without SFTP (e.g. JumpServer) automatically fall back to verified chunked Base64
// with zero per-request timeout penalty and zero risk of poisoning active SSH sessions.

interface SftpCapabilityEntry {
  supported: boolean;
  checkedAt: number;
  reason: string;
}

const SFTP_CAPABILITY_TTL_MS = 30 * 60 * 1000; // 30 min (reset immediately on reconnect/disconnect)
const SFTP_OPEN_TIMEOUT_MS = 4500;
const sftpCapabilityCache = new Map<string, SftpCapabilityEntry>();
const sftpProbeInFlight = new Map<string, Promise<SftpCapabilityEntry>>();

function getCurrentSshKey(): string | null {
  if (!globalSshConfig) return null;
  return `${globalSshConfig.sshHost}:${globalSshConfig.sshPort || 22}:${globalSshConfig.sshUser}`;
}

function getCachedSftpCapability(key: string | null): SftpCapabilityEntry | null {
  if (!key) return null;
  const entry = sftpCapabilityCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.checkedAt > SFTP_CAPABILITY_TTL_MS) {
    sftpCapabilityCache.delete(key);
    return null;
  }
  return entry;
}

function setCachedSftpCapability(key: string | null, supported: boolean, reason: string): SftpCapabilityEntry {
  const entry: SftpCapabilityEntry = { supported, checkedAt: Date.now(), reason };
  if (key) {
    sftpCapabilityCache.set(key, entry);
  }
  return entry;
}

function clearSftpCapabilityCache(key?: string | null): void {
  if (key) {
    sftpCapabilityCache.delete(key);
    sftpProbeInFlight.delete(key);
  } else {
    sftpCapabilityCache.clear();
    sftpProbeInFlight.clear();
  }
}

async function openSftpWithTimeout(ssh: SshClient, timeoutMs = SFTP_OPEN_TIMEOUT_MS): Promise<any> {
  return new Promise<any>((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        reject(new Error(`SFTP subsystem open timed out (${Math.round(timeoutMs / 1000)}s)`));
      }
    }, timeoutMs);
    ssh.sftp((err, client) => {
      if (done) {
        try {
          client?.end();
        } catch {
          // ignore
        }
        return;
      }
      done = true;
      clearTimeout(timer);
      if (err) return reject(err);
      resolve(client);
    });
  });
}

async function probeSftpOnIsolatedConnection(timeoutMs = SFTP_OPEN_TIMEOUT_MS): Promise<{ supported: boolean; reason: string }> {
  try {
    return await withSSH(async (probeSsh) => {
      const sftp = await openSftpWithTimeout(probeSsh, timeoutMs);
      try {
        // Verify SFTP actually handles protocol packets (some bastions accept channel open then close on first packet)
        await new Promise<void>((resolve, reject) => {
          let settled = false;
          const timer = setTimeout(() => {
            if (!settled) {
              settled = true;
              reject(new Error('SFTP realpath probe timed out'));
            }
          }, 3500);
          sftp.realpath('.', (err: Error | null) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            if (err) return reject(err);
            resolve();
          });
        });
        return { supported: true, reason: 'SFTP subsystem verified' };
      } finally {
        try {
          sftp.end();
        } catch {
          // ignore
        }
      }
    });
  } catch (err: any) {
    const msg = err?.message || 'SFTP subsystem unavailable';
    return { supported: false, reason: msg };
  }
}

async function ensureSftpCapability(forceProbe = false): Promise<SftpCapabilityEntry> {
  const key = getCurrentSshKey();
  if (!key) {
    return { supported: false, checkedAt: Date.now(), reason: 'SSH not configured' };
  }
  if (!forceProbe) {
    const cached = getCachedSftpCapability(key);
    if (cached) return cached;
  } else {
    sftpCapabilityCache.delete(key);
  }

  const existing = sftpProbeInFlight.get(key);
  if (existing) return existing;

  const probePromise = probeSftpOnIsolatedConnection(SFTP_OPEN_TIMEOUT_MS)
    .then((result) => setCachedSftpCapability(key, result.supported, result.reason))
    .finally(() => {
      sftpProbeInFlight.delete(key);
    });

  sftpProbeInFlight.set(key, probePromise);
  return probePromise;
}

async function uploadContentViaChunkedBase64(
  ssh: SshClient,
  remoteFilePath: string,
  buf: Buffer,
  tmpPath: string
): Promise<void> {
  const expectedSize = buf.length;
  const chunkSize = 128 * 1024;

  try {
    if (expectedSize === 0) {
      const emptyRes = await execSSH(
        ssh,
        `: > ${bashQuote(tmpPath)} && mv -f ${bashQuote(tmpPath)} ${bashQuote(remoteFilePath)} && echo "OK"`,
        undefined,
        15000
      );
      if (emptyRes.code !== 0 || !emptyRes.out.includes('OK')) {
        throw new Error(emptyRes.errOut.trim() || 'empty file write failed');
      }
      return;
    }

    // Fast path for files <= 128 KB (scripts, pipeline.env, manifests, typical FASTA/CSV):
    // single atomic write + byte-count verification + mv in one SSH exec.
    if (expectedSize <= chunkSize) {
      const b64 = buf.toString('base64');
      let lastErr: Error | null = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const singleCmd =
            `base64 -d > ${bashQuote(tmpPath)} && ` +
            `SZ=$(stat -c '%s' ${bashQuote(tmpPath)} 2>/dev/null || wc -c < ${bashQuote(tmpPath)} | tr -d ' '); ` +
            `if [ "$SZ" = "${expectedSize}" ]; then mv -f ${bashQuote(tmpPath)} ${bashQuote(remoteFilePath)} && echo "OK"; ` +
            `else rm -f ${bashQuote(tmpPath)}; echo "SIZE_MISMATCH:$SZ"; exit 1; fi`;
          const res = await execSSH(ssh, singleCmd, b64, 30000);
          if (res.code === 0 && res.out.includes('OK')) {
            return;
          }
          lastErr = new Error(res.out.trim() || res.errOut.trim() || `exited ${res.code}`);
        } catch (err: any) {
          lastErr = err instanceof Error ? err : new Error(String(err));
        }
      }
      throw lastErr || new Error('Base64 single-chunk upload failed');
    }

    // Multi-chunk path for large files (> 128 KB):
    // Each 128 KB chunk is decoded to a per-chunk temp file, byte-verified, and only then appended,
    // so retries are 100% idempotent and never corrupt the target file.
    const partPath = `${tmpPath}.part`;
    await execSSH(ssh, `: > ${bashQuote(tmpPath)} && rm -f ${bashQuote(partPath)}`, undefined, 15000);

    for (let offset = 0; offset < expectedSize; offset += chunkSize) {
      const slice = buf.subarray(offset, Math.min(expectedSize, offset + chunkSize));
      const b64 = slice.toString('base64');
      let chunkOk = false;
      let chunkErr: Error | null = null;

      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          const chunkCmd =
            `base64 -d > ${bashQuote(partPath)} && ` +
            `PSZ=$(stat -c '%s' ${bashQuote(partPath)} 2>/dev/null || wc -c < ${bashQuote(partPath)} | tr -d ' '); ` +
            `if [ "$PSZ" = "${slice.length}" ]; then cat ${bashQuote(partPath)} >> ${bashQuote(tmpPath)} && rm -f ${bashQuote(partPath)} && echo "CHUNK_OK"; ` +
            `else rm -f ${bashQuote(partPath)}; echo "CHUNK_MISMATCH:$PSZ"; exit 1; fi`;
          const res = await execSSH(ssh, chunkCmd, b64, 30000);
          if (res.code === 0 && res.out.includes('CHUNK_OK')) {
            chunkOk = true;
            break;
          }
          chunkErr = new Error(res.out.trim() || res.errOut.trim() || `chunk exited ${res.code}`);
        } catch (err: any) {
          chunkErr = err instanceof Error ? err : new Error(String(err));
        }
      }

      if (!chunkOk) {
        throw chunkErr || new Error('Base64 chunk upload failed');
      }
    }

    const verify = await execSSH(
      ssh,
      `SZ=$(stat -c '%s' ${bashQuote(tmpPath)} 2>/dev/null || wc -c < ${bashQuote(tmpPath)} | tr -d ' '); if [ "$SZ" = "${expectedSize}" ]; then mv -f ${bashQuote(tmpPath)} ${bashQuote(remoteFilePath)} && echo "OK"; else rm -f ${bashQuote(tmpPath)}; echo "SIZE_MISMATCH:$SZ"; exit 1; fi`,
      undefined,
      15000
    );
    if (verify.code !== 0 || !verify.out.includes('OK')) {
      throw new Error(`上传字节校验失败 (${verify.out.trim() || verify.errOut.trim()})`);
    }
  } catch (err: any) {
    await execSSH(ssh, `rm -f ${bashQuote(tmpPath)} ${bashQuote(`${tmpPath}.part`)}`, undefined, 10000).catch(() => undefined);
    throw err;
  }
}

async function uploadContentViaSsh(ssh: SshClient, remoteFilePath: string, content: string): Promise<void> {
  const buf = Buffer.from(content, 'utf8');
  const expectedSize = buf.length;
  const tmpPath = `${remoteFilePath}.upload_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.tmp`;
  const sshKey = getCurrentSshKey();

  // Auto-detect SFTP capability once on an isolated probe connection (never poisons caller's `ssh`)
  const capability = await ensureSftpCapability(false);

  // 1. Primary path: binary-clean SFTP atomic write (.tmp -> verify size -> mv) when SFTP is supported
  if (capability.supported) {
    try {
      const sftp = await openSftpWithTimeout(ssh, SFTP_OPEN_TIMEOUT_MS);
      try {
        await new Promise<void>((resolve, reject) => {
          const ws = sftp.createWriteStream(tmpPath, { flags: 'w' });
          let settled = false;
          const timeout = setTimeout(() => {
            if (!settled) {
              settled = true;
              try {
                ws.destroy();
              } catch {
                // ignore
              }
              reject(new Error('SFTP write timeout'));
            }
          }, 60000);
          ws.on('close', () => {
            if (!settled) {
              settled = true;
              clearTimeout(timeout);
              resolve();
            }
          });
          ws.on('error', (err: Error) => {
            if (!settled) {
              settled = true;
              clearTimeout(timeout);
              reject(err);
            }
          });
          ws.end(buf);
        });
      } finally {
        try {
          sftp.end();
        } catch {
          // ignore
        }
      }

      const verify = await execSSH(
        ssh,
        `SZ=$(stat -c '%s' ${bashQuote(tmpPath)} 2>/dev/null || wc -c < ${bashQuote(tmpPath)} | tr -d ' '); if [ "$SZ" = "${expectedSize}" ]; then mv -f ${bashQuote(tmpPath)} ${bashQuote(remoteFilePath)} && echo "OK"; else rm -f ${bashQuote(tmpPath)}; echo "SIZE_MISMATCH:$SZ"; exit 1; fi`,
        undefined,
        15000
      );
      if (verify.code === 0 && verify.out.includes('OK')) {
        return;
      }
      throw new Error(`SFTP 写入校验未通过 (${verify.out.trim() || verify.errOut.trim()})`);
    } catch (sftpErr: any) {
      // SFTP failed at runtime: cache SFTP as unavailable so subsequent operations skip it immediately,
      // and execute the one-time fallback on a fresh SSH connection so a wedged/closed socket cannot break fallback.
      const reason = sftpErr?.message || 'SFTP upload failed';
      setCachedSftpCapability(sshKey, false, reason);
      try {
        await withSSH(async (freshSsh) => {
          await execSSH(freshSsh, `rm -f ${bashQuote(tmpPath)}`, undefined, 10000).catch(() => undefined);
          await uploadContentViaChunkedBase64(freshSsh, remoteFilePath, buf, tmpPath);
        });
        return;
      } catch (fallbackErr: any) {
        throw new Error(
          `Failed to upload ${path.posix.basename(remoteFilePath)}: ${fallbackErr?.message || 'write error'}`
        );
      }
    }
  }

  // 2. Direct Base64 path (when SFTP is known unsupported on this bastion — zero SFTP overhead!)
  try {
    await uploadContentViaChunkedBase64(ssh, remoteFilePath, buf, tmpPath);
  } catch (err: any) {
    throw new Error(`Failed to upload ${path.posix.basename(remoteFilePath)}: ${err?.message || 'write error'}`);
  }
}

function isValidZipBuffer(buf: Buffer): boolean {
  if (buf.length < 22) return false;
  // Local file header magic: PK\x03\x04
  if (buf[0] !== 0x50 || buf[1] !== 0x4b || buf[2] !== 0x03 || buf[3] !== 0x04) {
    return false;
  }
  // End of Central Directory (EOCD) magic: PK\x05\x06 within last 66 KB
  const searchStart = Math.max(0, buf.length - 65558);
  for (let i = buf.length - 22; i >= searchStart; i -= 1) {
    if (buf[i] === 0x50 && buf[i + 1] === 0x4b && buf[i + 2] === 0x05 && buf[i + 3] === 0x06) {
      return true;
    }
  }
  return false;
}

async function readRemoteFileViaSftp(
  ssh: SshClient,
  remoteFilePath: string,
  expectedSize: number,
  maxBytes: number,
  idleTimeoutMs = 20000,
  totalTimeoutMs = 120000
): Promise<Buffer> {
  const sftp = await openSftpWithTimeout(ssh, SFTP_OPEN_TIMEOUT_MS);

  try {
    return await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let settled = false;

      const stream = sftp.createReadStream(remoteFilePath, { highWaterMark: 64 * 1024 });

      const finish = (err: Error | null, data?: Buffer) => {
        if (settled) return;
        settled = true;
        clearTimeout(totalTimer);
        clearTimeout(idleTimer);
        if (err) {
          try {
            stream.destroy();
          } catch {
            // ignore
          }
          reject(err);
        } else {
          resolve(data!);
        }
      };

      const totalTimer = setTimeout(() => {
        finish(new Error(`SFTP 读取超时 (${Math.round(totalTimeoutMs / 1000)}s)`));
      }, totalTimeoutMs);

      let idleTimer = setTimeout(() => {
        finish(new Error(`SFTP 数据流停滞超时 (${Math.round(idleTimeoutMs / 1000)}s)`));
      }, idleTimeoutMs);

      const resetIdle = () => {
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          finish(new Error(`SFTP 数据流停滞超时 (${Math.round(idleTimeoutMs / 1000)}s)`));
        }, idleTimeoutMs);
      };

      stream.on('data', (chunk: Buffer) => {
        resetIdle();
        const b = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        totalBytes += b.length;
        if (totalBytes > maxBytes) {
          finish(new Error(`文件超过允许上限 (${Math.round(maxBytes / (1024 * 1024))} MB)`));
          return;
        }
        chunks.push(b);
      });

      stream.on('end', () => {
        const result = Buffer.concat(chunks);
        if (expectedSize > 0 && result.length !== expectedSize) {
          finish(new Error(`SFTP 读取字节数不完整 (${result.length} / ${expectedSize} B)`));
          return;
        }
        finish(null, result);
      });

      stream.on('error', (streamErr: Error) => finish(streamErr));
    });
  } finally {
    try {
      sftp.end();
    } catch {
      // ignore
    }
  }
}

async function readRemoteFileViaChunkedBase64(
  ssh: SshClient,
  remoteFilePath: string,
  expectedSize: number,
  chunkBytes = 256 * 1024
): Promise<Buffer> {
  const totalChunks = Math.ceil(expectedSize / chunkBytes);
  const parts: Buffer[] = [];
  const quotedPath = bashQuote(remoteFilePath);

  for (let idx = 0; idx < totalChunks; idx += 1) {
    const remaining = expectedSize - idx * chunkBytes;
    const expectedLen = Math.min(chunkBytes, remaining);
    let chunkBuf: Buffer | null = null;
    let lastErr: Error | null = null;

    // Retry each small 256 KB ASCII chunk up to 3 times (3rd attempt uses a fresh SSH socket)
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const cmd = `dd if=${quotedPath} bs=${chunkBytes} skip=${idx} count=1 2>/dev/null | base64 | tr -d '\\r\\n'`;
        const res =
          attempt < 2
            ? await execSSH(ssh, cmd, undefined, 25000)
            : await withSSH((freshSsh) => execSSH(freshSsh, cmd, undefined, 25000));
        if (res.code !== 0) {
          throw new Error(res.errOut.trim() || `dd/base64 exited with code ${res.code}`);
        }
        const cleaned = res.out.replace(/[^A-Za-z0-9+/=]/g, '');
        const decoded = Buffer.from(cleaned, 'base64');
        if (decoded.length !== expectedLen) {
          throw new Error(
            `分片 ${idx + 1}/${totalChunks} 字节数不匹配 (${decoded.length} / ${expectedLen} B)`
          );
        }
        chunkBuf = decoded;
        break;
      } catch (e: any) {
        lastErr = e instanceof Error ? e : new Error(String(e));
      }
    }

    if (!chunkBuf) {
      throw new Error(
        `远程文件分片传输失败 (${idx + 1}/${totalChunks}): ${lastErr?.message || 'unknown error'}`
      );
    }
    parts.push(chunkBuf);
  }

  const full = Buffer.concat(parts);
  if (full.length !== expectedSize) {
    throw new Error(`远程文件拼接不完整 (${full.length} / ${expectedSize} B)`);
  }
  return full;
}

/**
 * Adaptive JumpServer-safe binary file reader:
 * 1. Queries exact file size & mtime on remote host.
 * 2. Auto-detects SFTP availability on an isolated probe (cached 30m per SSH endpoint).
 * 3. Uses binary-clean SFTP when supported; if unsupported or if SFTP errors at runtime,
 *    automatically caches fallback and transfers via verified 256 KB chunked ASCII Base64.
 */
async function readRemoteBinaryFile(
  ssh: SshClient,
  remoteFilePath: string,
  options: { maxBytes: number; requireZip?: boolean }
): Promise<{ buffer: Buffer; size: number; mtime: string; transport: 'sftp' | 'base64-chunked' }> {
  const metaCmd = `stat -c '%s %Y' ${bashQuote(remoteFilePath)} 2>/dev/null || (wc -c < ${bashQuote(remoteFilePath)} | awk '{print $1, 0}')`;
  const metaRes = await execSSH(ssh, metaCmd, undefined, 15000);
  const [sizeStr, mtimeStr] = metaRes.out.trim().split(/\s+/);
  const expectedSize = Number(sizeStr);
  const mtime = mtimeStr || '0';

  if (!Number.isFinite(expectedSize) || expectedSize <= 0) {
    throw new Error('远程文件为空或无法读取大小');
  }
  if (expectedSize > options.maxBytes) {
    const limitMb = Math.round(options.maxBytes / (1024 * 1024));
    throw new Error(
      `远程文件 (${(expectedSize / (1024 * 1024)).toFixed(1)} MB) 超过 ${limitMb} MB 上限`
    );
  }

  const sshKey = getCurrentSshKey();
  const capability = await ensureSftpCapability(false);
  let sftpErrorMsg = capability.supported ? '' : capability.reason;
  let needFreshSshForFallback = false;

  if (capability.supported) {
    try {
      const sftpBuf = await readRemoteFileViaSftp(ssh, remoteFilePath, expectedSize, options.maxBytes);
      if (!options.requireZip || isValidZipBuffer(sftpBuf)) {
        return { buffer: sftpBuf, size: expectedSize, mtime, transport: 'sftp' };
      }
      sftpErrorMsg = 'SFTP 返回的 ZIP 尾部校验未通过';
      setCachedSftpCapability(sshKey, false, sftpErrorMsg);
      needFreshSshForFallback = true;
    } catch (sftpErr: any) {
      sftpErrorMsg = sftpErr?.message || 'SFTP 不可用';
      setCachedSftpCapability(sshKey, false, sftpErrorMsg);
      needFreshSshForFallback = true;
    }
  }

  // Fallback / Direct Base64 path: JumpServer-safe 256 KB chunked ASCII Base64 transfer.
  // If SFTP just failed on `ssh`, open a fresh SSH connection so a wedged/closed socket never poisons fallback.
  const b64Buf = needFreshSshForFallback
    ? await withSSH((freshSsh) =>
        readRemoteFileViaChunkedBase64(freshSsh, remoteFilePath, expectedSize, 256 * 1024)
      )
    : await readRemoteFileViaChunkedBase64(ssh, remoteFilePath, expectedSize, 256 * 1024);

  if (options.requireZip && !isValidZipBuffer(b64Buf)) {
    throw new Error(
      `远程 Word (.docx) 文件本身可能尚未写入完成或已损坏 (大小 ${expectedSize} B; Transport: ${sftpErrorMsg || 'base64-chunked'})`
    );
  }
  return { buffer: b64Buf, size: expectedSize, mtime, transport: 'base64-chunked' };
}

async function readRemoteTextFileSafe(
  ssh: SshClient,
  remoteFilePath: string,
  maxBytes = 50 * 1024 * 1024
): Promise<string> {
  const existsRes = await execSSH(
    ssh,
    `[ -s ${bashQuote(remoteFilePath)} ] && echo "YES" || echo "NO"`,
    undefined,
    15000
  );
  if (existsRes.out.trim() !== 'YES') return '';
  const { buffer } = await readRemoteBinaryFile(ssh, remoteFilePath, { maxBytes });
  return buffer.toString('utf8');
}

async function readRemoteArchiveViaTempFile(
  ssh: SshClient,
  buildTarCmd: (tmpTarPath: string) => string,
  maxBytes = 150 * 1024 * 1024
): Promise<Buffer> {
  const tmpTar = `/tmp/abhumanize_dl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}.tar.gz`;
  try {
    const packRes = await execSSH(
      ssh,
      `${buildTarCmd(tmpTar)} && gzip -t ${bashQuote(tmpTar)}`,
      undefined,
      120000
    );
    if (packRes.code !== 0) {
      throw new Error(packRes.errOut.trim() || '远程打包交付物压缩包失败或无可打包文件');
    }
    const { buffer } = await readRemoteBinaryFile(ssh, tmpTar, { maxBytes });
    return buffer;
  } finally {
    await execSSH(ssh, `rm -f ${bashQuote(tmpTar)}`, undefined, 15000).catch(() => undefined);
  }
}

// Short-lived in-memory cache of parsed remote Word previews (avoids repeated JumpServer pulls on tab switch)
const remoteWordPreviewCache = new Map<string, { doc: any; expiresAt: number }>();
const WORD_PREVIEW_CACHE_TTL_MS = 5 * 60 * 1000;
const WORD_PREVIEW_CACHE_MAX = 6;

function getCachedRemoteWordPreview(cacheKey: string): any | null {
  const hit = remoteWordPreviewCache.get(cacheKey);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    remoteWordPreviewCache.delete(cacheKey);
    return null;
  }
  return hit.doc;
}

function setCachedRemoteWordPreview(cacheKey: string, doc: any): void {
  if (remoteWordPreviewCache.size >= WORD_PREVIEW_CACHE_MAX) {
    const oldestKey = remoteWordPreviewCache.keys().next().value;
    if (oldestKey) remoteWordPreviewCache.delete(oldestKey);
  }
  remoteWordPreviewCache.set(cacheKey, {
    doc,
    expiresAt: Date.now() + WORD_PREVIEW_CACHE_TTL_MS,
  });
}

function invalidateWordPreviewCache(batchId: string, targetName?: string): void {
  const prefix = targetName ? `${batchId}:${targetName}:` : `${batchId}:`;
  for (const key of remoteWordPreviewCache.keys()) {
    if (key.startsWith(prefix)) {
      remoteWordPreviewCache.delete(key);
    }
  }
}

// ==================== Health & Built-in Sample Loader ====================

app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok' });
});

app.get('/api/samples', (_req, res) => {
  try {
    const inputRoot = path.resolve(process.cwd(), 'input');
    const targetsDir = path.resolve(inputRoot, 'Targets');
    const mutationDir = path.resolve(inputRoot, 'Mutation');

    const safeReadDir = (dir: string): Array<{ fileName: string; content: string }> => {
      if (!dir.startsWith(inputRoot + path.sep) || !fs.existsSync(dir)) return [];
      const files = fs
        .readdirSync(dir)
        .filter((f) => f.endsWith('.txt'))
        .sort();
      return files.map((fileName) => {
        const fullPath = path.resolve(dir, fileName);
        if (!fullPath.startsWith(dir + path.sep)) {
          throw new Error('Path traversal blocked');
        }
        return {
          fileName,
          content: fs.readFileSync(fullPath, 'utf-8'),
        };
      });
    };

    res.json({
      targets: safeReadDir(targetsDir),
      mutations: safeReadDir(mutationDir),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ==================== SSH Connection Management ====================

app.get('/api/ssh/status', async (_req, res) => {
  if (!globalSshConfig) {
    return res.json({ connected: false });
  }
  try {
    await withSSH(async (ssh) => {
      await execSSH(ssh, 'echo "OK"');
    });
    const cap = getCachedSftpCapability(getCurrentSshKey());
    res.json({
      connected: true,
      host: globalSshConfig.sshHost,
      user: globalSshConfig.sshUser,
      sftpSupported: cap ? cap.supported : null,
      transportMode: cap ? (cap.supported ? 'sftp' : 'base64-chunked') : 'auto',
    });
  } catch {
    res.json({ connected: false });
  }
});

app.post('/api/ssh/connect', async (req, res) => {
  try {
    const { sshHost, sshPort, sshUser, sshPass, scriptDir } = req.body || {};
    const host = String(sshHost || '').trim();
    const user = String(sshUser || '').trim();
    const port = Number(sshPort) || 22;
    if (!host || !user) {
      return res.status(400).json({ success: false, message: 'SSH 主机和用户名不能为空' });
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return res.status(400).json({ success: false, message: 'SSH 端口号无效' });
    }

    globalSshConfig = {
      sshHost: host,
      sshPort: port,
      sshUser: user,
      sshPass: String(sshPass ?? ''),
    };
    clearSftpCapabilityCache(getCurrentSshKey());

    let hostname = host;
    let scriptDirExists = true;
    let slurmAvailable = false;

    await withSSH(async (ssh) => {
      const checkCmd = scriptDir
        ? `hostname && ([ -d ${bashQuote(assertSafeRemotePath(scriptDir, 'scriptDir'))} ] && echo "SCRIPT_OK" || echo "SCRIPT_MISSING") && (command -v squeue >/dev/null 2>&1 && echo "SLURM_OK" || echo "SLURM_MISSING")`
        : `hostname && echo "SCRIPT_OK" && (command -v squeue >/dev/null 2>&1 && echo "SLURM_OK" || echo "SLURM_MISSING")`;
      const result = await execSSH(ssh, checkCmd);
      const lines = result.out.trim().split('\n');
      if (lines[0]) hostname = lines[0].trim();
      scriptDirExists = result.out.includes('SCRIPT_OK');
      slurmAvailable = result.out.includes('SLURM_OK');
    });

    // Proactively detect SFTP capability on an isolated probe connection so bastions
    // without SFTP immediately cache fallback to verified chunked Base64 (0 ms penalty later).
    const sftpCap = await ensureSftpCapability(true);

    res.json({
      success: true,
      message: 'SSH 连接已建立',
      hostname,
      scriptDirExists,
      slurmAvailable,
      sftpSupported: sftpCap.supported,
      transportMode: sftpCap.supported ? 'sftp' : 'base64-chunked',
      sftpReason: sftpCap.reason,
    });
  } catch (error: any) {
    globalSshConfig = null;
    clearSftpCapabilityCache();
    res.status(500).json({ success: false, message: error.message || 'SSH 连接失败' });
  }
});

app.post('/api/ssh/disconnect', (_req, res) => {
  globalSshConfig = null;
  clearSftpCapabilityCache();
  res.json({ success: true, message: 'SSH 连接已断开' });
});

// ==================== Submit Sequential Batch Job ====================

interface SubmitTargetPayload {
  prefix: string;
  antibodyType: AntibodyType;
  baseName: string;
  slurmTargetId: string;
  rawContent: string;
  mandatorySitesText: string;
  selectedSitesContent: string | null;
  effectiveParams: TargetPipelineParams;
}

app.post('/api/submit', async (req, res) => {
  try {
    const { batchId, toolchain, targets } = req.body as {
      batchId: string;
      toolchain: ToolchainSettings;
      targets: SubmitTargetPayload[];
    };

    if (!toolchain?.remoteBasePath) {
      return res.status(400).json({ error: '缺少远程工作根目录 (remoteBasePath)' });
    }
    if (!Array.isArray(targets) || targets.length === 0) {
      return res.status(400).json({ error: '至少需要提交 1 个有效靶点' });
    }

    const safeBatchId = assertSafeIdentifier(batchId || `batch_${Date.now()}`, 'batchId');
    const safeRemoteBase = assertSafeRemotePath(toolchain.remoteBasePath, 'remoteBasePath');
    const batchPath = `${safeRemoteBase}/jobs/${safeBatchId}`;

    // Validate all targets up front before touching remote server
    const validatedTargets = targets.map((t) => ({
      ...t,
      prefix: assertSafeIdentifier(t.prefix, 'target prefix'),
      antibodyType: (t.antibodyType === 'VHH' ? 'VHH' : 'VHVL') as AntibodyType,
    }));

    const orderedTargets = validatedTargets.map((t) => ({
      prefix: t.prefix,
      antibodyType: t.antibodyType,
    }));
    const vhhPipelineScript = generatePipelineScriptForModality(toolchain, 'VHH');
    const vhvlPipelineScript = generatePipelineScriptForModality(toolchain, 'VHVL');
    const batchDispatcherScript = generateBatchDispatcherScript(
      batchPath,
      orderedTargets,
      toolchain.cooldownSeconds ?? 15
    );

    const manifest = {
      batchId: safeBatchId,
      createdAt: new Date().toISOString(),
      scheduleMode: 'sequential',
      cooldownSeconds: toolchain.cooldownSeconds ?? 15,
      scriptDir: toolchain.scriptDir,
      pipelineScripts: {
        VHH: 'run_ultimate_pipeline_full_VHH.sh',
        VHVL: 'run_ultimate_pipeline_full_VHVL.sh',
      },
      targets: validatedTargets.map((t, idx) => ({
        order: idx + 1,
        prefix: t.prefix,
        antibodyType: t.antibodyType,
        baseName: t.baseName,
        slurmTargetId: t.slurmTargetId,
        hasMandatorySites: Boolean(t.mandatorySitesText && t.mandatorySitesText.trim()),
        effectiveParams: t.effectiveParams,
      })),
    };

    await withSSH(async (ssh) => {
      const mkdirCmd = `mkdir -p ${bashQuote(`${batchPath}/Targets`)} ${bashQuote(`${batchPath}/Mutation`)} ${bashQuote(`${batchPath}/logs`)}`;
      const mkdirRes = await execSSH(ssh, mkdirCmd);
      if (mkdirRes.code !== 0) {
        throw new Error(`创建远程目录失败: ${mkdirRes.errOut || '权限不足或路径不存在'}`);
      }

      // Upload manifest, dual modality main scripts (VHH & VHVL), and single sequential dispatcher
      await uploadContentViaSsh(ssh, `${batchPath}/batch_manifest.json`, JSON.stringify(manifest, null, 2));
      await uploadContentViaSsh(ssh, `${batchPath}/run_ultimate_pipeline_full_VHH.sh`, vhhPipelineScript);
      await uploadContentViaSsh(ssh, `${batchPath}/run_ultimate_pipeline_full_VHVL.sh`, vhvlPipelineScript);
      await uploadContentViaSsh(ssh, `${batchPath}/batch_run_all.sh`, batchDispatcherScript);

      // Upload each target .txt, per-target pipeline.env, optional mandatory sites & selected sites
      for (const target of validatedTargets) {
        const targetSandbox = `${batchPath}/Targets/${target.prefix}`;
        await execSSH(ssh, `mkdir -p ${bashQuote(targetSandbox)}`);
        await uploadContentViaSsh(ssh, `${batchPath}/Targets/${target.prefix}.txt`, target.rawContent);

        const envText = generateTargetPipelineEnv(target.effectiveParams, toolchain, target.antibodyType);
        await uploadContentViaSsh(ssh, `${targetSandbox}/pipeline.env`, envText);

        if (target.mandatorySitesText && target.mandatorySitesText.trim()) {
          await uploadContentViaSsh(
            ssh,
            `${batchPath}/Mutation/${target.prefix}_mutation_sites.txt`,
            target.mandatorySitesText
          );
        }

        if (target.selectedSitesContent && target.selectedSitesContent.trim()) {
          await uploadContentViaSsh(
            ssh,
            `${targetSandbox}/stage1_selected_sites.txt`,
            target.selectedSitesContent
          );
        }
      }

      await execSSH(
        ssh,
        `chmod +x ${bashQuote(`${batchPath}/batch_run_all.sh`)} ${bashQuote(`${batchPath}/run_ultimate_pipeline_full_VHH.sh`)} ${bashQuote(`${batchPath}/run_ultimate_pipeline_full_VHVL.sh`)}`
      );

      // Launch strictly sequential batch dispatcher in background (detached via setsid/nohup) and verify startup
      const launchCmd = `nohup bash ${bashQuote(`${batchPath}/batch_run_all.sh`)} > ${bashQuote(`${batchPath}/logs/batch_run.log`)} 2>&1 < /dev/null & BPID=$!; sleep 0.3; if kill -0 "$BPID" 2>/dev/null; then echo "LAUNCH_OK:$BPID"; else echo "LAUNCH_EXITED"; fi`;
      const launchRes = await execSSH(ssh, launchCmd, undefined, 20000);
      if (launchRes.code !== 0) {
        throw new Error(`启动远程批处理脚本失败: ${launchRes.errOut}`);
      }
    });

    res.json({
      success: true,
      batchId: safeBatchId,
      batchPath,
      targetCount: validatedTargets.length,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || '提交任务失败' });
  }
});

// ==================== Query Jobs, 5-Stage Progress & Live Slurm Queue ====================

app.post('/api/jobs', async (req, res) => {
  try {
    const { remoteBasePath } = req.body || {};
    if (!remoteBasePath) {
      return res.status(400).json({ error: 'remoteBasePath is required' });
    }
    const safeRemoteBase = assertSafeRemotePath(remoteBasePath, 'remoteBasePath');
    const jobsRoot = `${safeRemoteBase}/jobs`;

    const probeScript = `
set +e
echo "===SQUEUE==="
squeue -h -u "$USER" -o "%j|%t" 2>/dev/null || true
echo "===PS==="
ps -u "$USER" -o args= 2>/dev/null | grep -E "batch_run_all|run_ultimate_pipeline_full" | grep -v grep || true
echo "===BATCHES==="
if [ -d ${bashQuote(jobsRoot)} ]; then
  cd ${bashQuote(jobsRoot)} || exit 0
  for b in $(ls -1t 2>/dev/null); do
    [ -d "$b/Targets" ] || continue
    b_mtime=$(stat -c "%Y" "$b" 2>/dev/null || echo "0")
    echo "BATCH|$b|$b_mtime"
    if [ -f "$b/batch_manifest.json" ]; then
      echo "MANIFEST_BEGIN|$b"
      cat "$b/batch_manifest.json"
      echo ""
      echo "MANIFEST_END|$b"
    fi
    for f in "$b"/Targets/*.txt; do
      [ -e "$f" ] || continue
      fname=$(basename "$f")
      prefix="\${fname%.txt}"
      tdir="$b/Targets/$prefix"
      ab_type="VHH"
      grep -q " VL" "$f" 2>/dev/null && ab_type="VHVL"
      head_base=$(grep -m1 " VH" "$f" 2>/dev/null | awk '{print $1}')
      s1_done=0; [ -s "$tdir/stage1_af3_structure_analysis.csv" ] && s1_done=1
      s1_started=0; [ -d "$tdir/stage1_af3_json" ] && s1_started=1
      s2_done=0; [ -s "$tdir/stage2_af3_structure_analysis.csv" ] && s2_done=1
      s2_started=0; [ -d "$tdir/stage2_af3_json" ] && s2_started=1
      s3_done=0; [ -s "$tdir/stage3_af3_structure_analysis.csv" ] && s3_done=1
      s3_started=0; [ -d "$tdir/stage3_af3_json" ] && s3_started=1
      s4a_done=0; [ -s "$tdir/stage4a_progen2.csv" ] && s4a_done=1
      s4b_done=0; [ -s "$tdir/stage4b_ada.csv" ] && s4b_done=1
      s4c_done=0; [ -s "$tdir/stage4c_biophi_oasis.csv" ] && s4c_done=1
      has_docx=0
      if [ -s "$tdir/\${prefix}_Humanization_Report.docx" ] || [ -s "$tdir/\${prefix}_antibody_humanization_report.docx" ]; then has_docx=1; fi
      has_fasta=0; [ -s "$tdir/\${prefix}_top_dreamteam_for_synthesis.fasta" ] && has_fasta=1
      has_dash=0; [ -s "$tdir/\${prefix}_ultimate_af3_full_report_dashboard.csv" ] && has_dash=1
      has_dream=0; [ -s "$tdir/\${prefix}_top_dreamteam_report.csv" ] && has_dream=1
      latest_log=$(ls -1t "$tdir/\${prefix}_logs"/pipeline_audit_trail_*.log 2>/dev/null | head -n 1 || true)
      latest_log_name=$(basename "$latest_log" 2>/dev/null || true)
      t_state=""
      [ -f "$tdir/.target_state" ] && t_state=$(head -n 1 "$tdir/.target_state" 2>/dev/null | tr -d '|\\r\\n' || true)
      echo "TARGET|$b|$prefix|$ab_type|$head_base|$s1_started|$s1_done|$s2_started|$s2_done|$s3_started|$s3_done|$s4a_done|$s4b_done|$s4c_done|$has_docx|$has_fasta|$has_dash|$has_dream|$latest_log_name|$t_state"
    done
  done
fi
`;

    const { out } = await withSSH(async (ssh) => execSSH(ssh, probeScript));

    const squeueSection = out.split('===SQUEUE===')[1]?.split('===PS===')[0]?.trim() || '';
    const psSection = out.split('===PS===')[1]?.split('===BATCHES===')[0]?.trim() || '';
    const batchesSection = out.split('===BATCHES===')[1]?.trim() || '';

    const slurmJobs: Array<{ name: string; state: string }> = squeueSection
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.includes('|'))
      .map((l) => {
        const [name, state] = l.split('|');
        return { name: name.trim(), state: state.trim() };
      });

    const psLines = psSection.split('\n').map((l) => l.trim()).filter(Boolean);

    const batchesMap = new Map<string, BatchJobStatus>();
    const manifestsMap = new Map<string, any>();

    const lines = batchesSection.split('\n');
    let readingManifestFor: string | null = null;
    let manifestBuf: string[] = [];

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      if (line.startsWith('MANIFEST_BEGIN|')) {
        readingManifestFor = line.slice('MANIFEST_BEGIN|'.length);
        manifestBuf = [];
        continue;
      }
      if (line.startsWith('MANIFEST_END|')) {
        if (readingManifestFor) {
          try {
            manifestsMap.set(readingManifestFor, JSON.parse(manifestBuf.join('\n')));
          } catch {
            // ignore malformed manifest
          }
        }
        readingManifestFor = null;
        manifestBuf = [];
        continue;
      }
      if (readingManifestFor) {
        manifestBuf.push(rawLine);
        continue;
      }

      if (line.startsWith('BATCH|')) {
        const [, batchId, mtimeStr] = line.split('|');
        const mtime = Number(mtimeStr) || 0;
        const batchRunning = psLines.some((p) => p.includes(`/jobs/${batchId}/`));
        batchesMap.set(batchId, {
          batchId,
          createdAt: mtime > 0 ? new Date(mtime * 1000).toISOString() : '',
          batchRunning,
          totalTargets: 0,
          completedTargets: 0,
          failedTargets: 0,
          targets: [],
        });
        continue;
      }

      if (line.startsWith('TARGET|')) {
        const parts = line.split('|');
        const [
          ,
          batchId,
          prefix,
          abType,
          headBase,
          s1Started,
          s1Done,
          s2Started,
          s2Done,
          s3Started,
          s3Done,
          s4aDone,
          s4bDone,
          s4cDone,
          hasDocx,
          hasFasta,
          hasDash,
          hasDream,
          latestLogFile,
          targetStateRaw = '',
        ] = parts;

        const batch = batchesMap.get(batchId);
        if (!batch) continue;

        const manifest = manifestsMap.get(batchId);
        const manifestTarget = manifest?.targets?.find((mt: any) => mt.prefix === prefix);
        const targetIdToken =
          manifestTarget?.slurmTargetId ||
          (headBase ? `000000001_${headBase}_Parental_Murine`.split('_').slice(1, 3).join('_') : prefix);

        let slurmMsaRunning = 0;
        let slurmMsaPending = 0;
        let slurmFoldRunning = 0;
        let slurmFoldPending = 0;

        const tokenEsc = targetIdToken ? escapeRegExp(targetIdToken) : '';
        const msaRegex = tokenEsc ? new RegExp(`^AF3MSA_(?:.*_)?${tokenEsc}(?:_|$)`) : null;
        const foldRegex = tokenEsc ? new RegExp(`^AF3Fold_(?:.*_)?${tokenEsc}(?:_|$)`) : null;

        for (const sj of slurmJobs) {
          const isSlurmRunning = sj.state === 'R' || sj.state === 'CG';
          if (msaRegex && msaRegex.test(sj.name)) {
            if (isSlurmRunning) slurmMsaRunning += 1;
            else slurmMsaPending += 1;
          } else if (foldRegex && foldRegex.test(sj.name)) {
            if (isSlurmRunning) slurmFoldRunning += 1;
            else slurmFoldPending += 1;
          }
        }

        const batchPathMarker = `/jobs/${batchId}/`;
        const prefixBoundaryRe = new RegExp(`(?:^|\\s|["'])${escapeRegExp(prefix)}(?:$|\\s|["'])`);
        const isTargetProcActive = psLines.some(
          (p) =>
            p.includes(batchPathMarker) &&
            p.includes('run_ultimate_pipeline_full') &&
            prefixBoundaryRe.test(p)
        );
        const hasSlurmActive = slurmMsaRunning + slurmMsaPending + slurmFoldRunning + slurmFoldPending > 0;
        const isCompleted = hasDocx === '1';

        const s1Ok = s1Done === '1';
        const s2Ok = s2Done === '1';
        const s3Ok = s3Done === '1';
        const s4Ok = s4aDone === '1' && s4bDone === '1' && s4cDone === '1';
        const s5Ok = isCompleted;

        let currentStage = 0;
        if (s5Ok) currentStage = 5;
        else if (s4Ok) currentStage = 5;
        else if (s3Ok) currentStage = 4;
        else if (s2Ok) currentStage = 3;
        else if (s1Ok) currentStage = 2;
        else if (s1Started === '1' || isTargetProcActive || hasSlurmActive) currentStage = 1;

        const targetStateFailed = targetStateRaw.startsWith('FAILED');

        let status: TargetJobStatus['status'] = 'Pending';
        if (isCompleted) {
          status = 'Completed';
        } else if (isTargetProcActive || hasSlurmActive) {
          status = 'Running';
        } else if (batch.batchRunning) {
          // If the sequential runner is active, targets explicitly marked FAILED earlier stay Failed/Stopped,
          // while remaining targets (even with partial checkpoints from an earlier interrupted run) are Queued.
          status = targetStateFailed ? 'Failed/Stopped' : 'Queued';
        } else {
          status = 'Failed/Stopped';
        }

        const mkStage = (num: number, label: string, done: boolean, started: boolean, detail?: string): StageCheckpoint => {
          if (done) return { stage: num, label, status: 'completed', detail };
          if (status === 'Running' && currentStage === num) return { stage: num, label, status: 'running', detail };
          if (status === 'Failed/Stopped' && (currentStage === num || started)) {
            return { stage: num, label, status: 'failed', detail };
          }
          return { stage: num, label, status: 'pending', detail };
        };

        const s4Parts = [
          s4aDone === '1' ? 'ProGen2' : '',
          s4bDone === '1' ? 'ADA' : '',
          s4cDone === '1' ? 'OASIS' : '',
        ].filter(Boolean);

        const stages: StageCheckpoint[] = [
          mkStage(1, 'S1 初筛', s1Ok, s1Started === '1'),
          mkStage(2, 'S2 MBE重组', s2Ok, s2Started === '1'),
          mkStage(3, 'S3 AF3精修', s3Ok, s3Started === '1'),
          mkStage(4, 'S4 免疫评估', s4Ok, s4aDone === '1' || s4bDone === '1' || s4cDone === '1', s4Parts.length ? s4Parts.join('/') : undefined),
          mkStage(5, 'S5 报告交付', s5Ok, hasDash === '1' || hasDream === '1'),
        ];

        batch.targets.push({
          prefix,
          antibodyType: abType === 'VHVL' ? 'VHVL' : 'VHH',
          status,
          currentStage,
          stages,
          slurmMsaRunning,
          slurmMsaPending,
          slurmFoldRunning,
          slurmFoldPending,
          hasWordReport: hasDocx === '1',
          hasFasta: hasFasta === '1',
          hasDashboardCsv: hasDash === '1',
          hasDreamteamCsv: hasDream === '1',
          latestLogFile: latestLogFile || undefined,
          effectiveParams: manifestTarget?.effectiveParams,
        });
      }
    }

    // Reorder targets by manifest order if present & calculate summary stats
    const result: BatchJobStatus[] = [];
    for (const batch of batchesMap.values()) {
      const manifest = manifestsMap.get(batch.batchId);
      if (manifest?.createdAt) batch.createdAt = manifest.createdAt;
      if (Array.isArray(manifest?.targets)) {
        const orderMap = new Map<string, number>();
        manifest.targets.forEach((mt: any, i: number) => orderMap.set(mt.prefix, i));
        batch.targets.sort((a, b) => (orderMap.get(a.prefix) ?? 9999) - (orderMap.get(b.prefix) ?? 9999));
      }
      batch.totalTargets = batch.targets.length;
      batch.completedTargets = batch.targets.filter((t) => t.status === 'Completed').length;
      batch.failedTargets = batch.targets.filter((t) => t.status === 'Failed/Stopped').length;
      result.push(batch);
    }

    res.json(result);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ==================== Live Audit Logs ====================

app.get('/api/jobs/:batchId/logs', async (req, res) => {
  try {
    const batchId = assertSafeIdentifier(req.params.batchId, 'batchId');
    const remoteBasePath = assertSafeRemotePath(String(req.query.remoteBasePath || ''), 'remoteBasePath');
    const targetPrefix = req.query.target ? assertSafeIdentifier(String(req.query.target), 'target') : null;
    const tailLines = Math.max(50, Math.min(2000, Number(req.query.lines) || 350));

    const batchPath = `${remoteBasePath}/jobs/${batchId}`;
    let cmd = `tail -n ${tailLines} ${bashQuote(`${batchPath}/logs/batch_run.log`)} 2>/dev/null || echo "(暂无批处理日志)"`;
    if (targetPrefix) {
      const logDir = `${batchPath}/Targets/${targetPrefix}/${targetPrefix}_logs`;
      cmd = `LATEST=$(ls -1t ${bashQuote(logDir)}/pipeline_audit_trail_*.log 2>/dev/null | head -n 1); if [ -n "$LATEST" ]; then echo "=== FILE: $LATEST ==="; tail -n ${tailLines} "$LATEST"; else echo "(该靶点尚未生成审计日志，可能仍在排队等待顺序调度)"; fi`;
    }

    const { out } = await withSSH(async (ssh) => execSSH(ssh, cmd));
    res.json({ log: out });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ==================== Resume or Stage-Level Partial Rerun ====================

app.post('/api/jobs/:batchId/resume', async (req, res) => {
  try {
    const batchId = assertSafeIdentifier(req.params.batchId, 'batchId');
    const { remoteBasePath, targetPrefix, fromStage, updatedParams, toolchain, antibodyType } = req.body as {
      remoteBasePath: string;
      targetPrefix?: string;
      fromStage?: number;
      updatedParams?: TargetPipelineParams;
      toolchain?: ToolchainSettings;
      antibodyType?: AntibodyType;
    };

    const safeRemoteBase = assertSafeRemotePath(remoteBasePath, 'remoteBasePath');
    const batchPath = `${safeRemoteBase}/jobs/${batchId}`;
    const safeTarget = targetPrefix ? assertSafeIdentifier(targetPrefix, 'targetPrefix') : null;

    let conflictError = false;

    await withSSH(async (ssh) => {
      // Prevent launching a duplicate batch_run_all.sh while the batch runner is already active
      const activeCheck = await execSSH(
        ssh,
        `ps -u "$USER" -o args= 2>/dev/null | grep -F ${bashQuote(`/jobs/${batchId}/batch_run_all.sh`)} | grep -v grep || true`,
        undefined,
        15000
      );
      if (activeCheck.out.trim()) {
        conflictError = true;
        return;
      }

      if (safeTarget) {
        const targetDir = `${batchPath}/Targets/${safeTarget}`;

        // Update pipeline.env and sync batch_manifest.json if user tweaked downstream params before rerunning
        if (updatedParams && toolchain) {
          const envText = generateTargetPipelineEnv(
            updatedParams,
            toolchain,
            antibodyType === 'VHH' ? 'VHH' : 'VHVL'
          );
          await uploadContentViaSsh(ssh, `${targetDir}/pipeline.env`, envText);

          // Keep batch_manifest.json synchronized so subsequent polls & Resume modals reflect updated params
          const manifestPath = `${batchPath}/batch_manifest.json`;
          const manifestRes = await execSSH(
            ssh,
            `[ -f ${bashQuote(manifestPath)} ] && cat ${bashQuote(manifestPath)} || true`,
            undefined,
            15000
          );
          if (manifestRes.out.trim()) {
            try {
              const manifestObj = JSON.parse(manifestRes.out);
              if (Array.isArray(manifestObj?.targets)) {
                let mutated = false;
                for (const mt of manifestObj.targets) {
                  if (mt && mt.prefix === safeTarget) {
                    mt.effectiveParams = { ...(mt.effectiveParams || {}), ...updatedParams };
                    mutated = true;
                  }
                }
                if (mutated) {
                  await uploadContentViaSsh(ssh, manifestPath, JSON.stringify(manifestObj, null, 2));
                }
              }
            } catch {
              // Non-fatal if legacy batch has malformed/absent manifest
            }
          }
        }

        // Clear previous FAILED state marker before relaunching
        await execSSH(ssh, `rm -f ${bashQuote(`${targetDir}/.target_state`)}`, undefined, 15000);

        // Clean only anchors for fromStage and downstream stages, preserving upstream AF3 cache!
        const stageNum = Number(fromStage);
        if (Number.isInteger(stageNum) && stageNum >= 1 && stageNum <= 5) {
          const filesToClean: string[] = [];
          if (stageNum <= 5) {
            filesToClean.push(
              `${targetDir}/${safeTarget}_Humanization_Report.docx`,
              `${targetDir}/${safeTarget}_antibody_humanization_report.docx`,
              `${targetDir}/${safeTarget}_top_dreamteam_report.csv`,
              `${targetDir}/${safeTarget}_top_dreamteam_for_synthesis.fasta`,
              `${targetDir}/${safeTarget}_ultimate_af3_full_report.csv`,
              `${targetDir}/${safeTarget}_ultimate_af3_full_report_dashboard.csv`
            );
          }
          if (stageNum <= 4) {
            filesToClean.push(
              `${targetDir}/stage4a_progen2.csv`,
              `${targetDir}/stage4b_ada.csv`,
              `${targetDir}/stage4c_biophi_oasis.xlsx`,
              `${targetDir}/stage4c_biophi_oasis.csv`
            );
          }
          if (stageNum <= 3) {
            filesToClean.push(
              `${targetDir}/stage3_elite_300.csv`,
              `${targetDir}/stage3_af3_structure_analysis.csv`,
              `${targetDir}/stage3_af3_json/.done_3_2_msa_hijack`,
              `${targetDir}/stage3_af3_json/result/.done_3_3_af3`
            );
          }
          if (stageNum <= 2) {
            filesToClean.push(
              `${targetDir}/stage2_antibody_combinations.csv`,
              `${targetDir}/stage2_af3_structure_analysis.csv`,
              `${targetDir}/stage2_af3_json/.done_2_2_msa_hijack`,
              `${targetDir}/stage2_af3_json/result/.done_2_3_af3`
            );
          }
          if (stageNum <= 1) {
            filesToClean.push(
              `${targetDir}/stage1_antibody_combinations.csv`,
              `${targetDir}/stage1_af3_structure_analysis.csv`,
              `${targetDir}/stage1_af3_json/.done_1_2_msa_hijack`,
              `${targetDir}/stage1_af3_json/result/.done_1_3_af3`
            );
          }
          if (filesToClean.length > 0) {
            const rmCmd = `rm -f ${filesToClean.map(bashQuote).join(' ')}`;
            await execSSH(ssh, rmCmd);
          }
        }

        const cmd = `nohup bash ${bashQuote(`${batchPath}/batch_run_all.sh`)} ${bashQuote(safeTarget)} >> ${bashQuote(`${batchPath}/logs/batch_run.log`)} 2>&1 < /dev/null & sleep 0.25`;
        await execSSH(ssh, cmd, undefined, 20000);
        invalidateWordPreviewCache(batchId, safeTarget);
      } else {
        // Clear stale FAILED state markers across unfinished targets before batch-level resume
        await execSSH(
          ssh,
          `rm -f ${bashQuote(`${batchPath}/Targets`)}/*/.target_state 2>/dev/null || true`,
          undefined,
          15000
        );
        const cmd = `nohup bash ${bashQuote(`${batchPath}/batch_run_all.sh`)} >> ${bashQuote(`${batchPath}/logs/batch_run.log`)} 2>&1 < /dev/null & sleep 0.25`;
        await execSSH(ssh, cmd, undefined, 20000);
        invalidateWordPreviewCache(batchId);
      }
    });

    if (conflictError) {
      return res.status(409).json({
        error: '该批次的顺序调度器当前正在运行中，为防止并发争抢 GPU 请先停止当前任务或等待其结束后再续跑/重跑。',
      });
    }

    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ==================== Safe Cancel (pkill + targeted Slurm scancel) & Delete ====================

app.post('/api/jobs/:batchId/cancel', async (req, res) => {
  try {
    const batchId = assertSafeIdentifier(req.params.batchId, 'batchId');
    const safeRemoteBase = assertSafeRemotePath(req.body?.remoteBasePath || '', 'remoteBasePath');
    const batchPath = `${safeRemoteBase}/jobs/${batchId}`;

    const cancelScript = `
pkill -f ${bashQuote(`/jobs/${batchId}/`)} 2>/dev/null || true
if [ -d ${bashQuote(`${batchPath}/Targets`)} ]; then
  for f in ${bashQuote(`${batchPath}/Targets`)}/*.txt; do
    [ -e "$f" ] || continue
    head_base=$(grep -m1 " VH" "$f" 2>/dev/null | awk '{print $1}')
    if [ -n "$head_base" ]; then
      tid=$(echo "000000001_\${head_base}_Parental_Murine" | awk -F'_' '{print $2"_"$3}')
      if [ -n "$tid" ]; then
        squeue -h -u "$USER" -o "%i %j" 2>/dev/null | awk -v pat="$tid" '$2 ~ /^(AF3MSA_|AF3Fold_)/ && index($2, pat) > 0 {print $1}' | xargs -r scancel 2>/dev/null || true
      fi
    fi
  done
fi
`;
    await withSSH(async (ssh) => execSSH(ssh, cancelScript));
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/jobs/:batchId/cancel/:targetName', async (req, res) => {
  try {
    const batchId = assertSafeIdentifier(req.params.batchId, 'batchId');
    const targetName = assertSafeIdentifier(req.params.targetName, 'targetName');
    const safeRemoteBase = assertSafeRemotePath(req.body?.remoteBasePath || '', 'remoteBasePath');
    const targetTxt = `${safeRemoteBase}/jobs/${batchId}/Targets/${targetName}.txt`;

    const cancelScript = `
pkill -f ${bashQuote(`${batchId}/Targets/${targetName}`)} 2>/dev/null || true
pkill -f ${bashQuote(`input.txt ${targetName}`)} 2>/dev/null || true
if [ -f ${bashQuote(targetTxt)} ]; then
  head_base=$(grep -m1 " VH" ${bashQuote(targetTxt)} 2>/dev/null | awk '{print $1}')
  if [ -n "$head_base" ]; then
    tid=$(echo "000000001_\${head_base}_Parental_Murine" | awk -F'_' '{print $2"_"$3}')
    if [ -n "$tid" ]; then
      squeue -h -u "$USER" -o "%i %j" 2>/dev/null | awk -v pat="$tid" '$2 ~ /^(AF3MSA_|AF3Fold_)/ && index($2, pat) > 0 {print $1}' | xargs -r scancel 2>/dev/null || true
    fi
  fi
fi
`;
    await withSSH(async (ssh) => execSSH(ssh, cancelScript));
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.delete('/api/jobs/:batchId/delete', async (req, res) => {
  try {
    const batchId = assertSafeIdentifier(req.params.batchId, 'batchId');
    const safeRemoteBase = assertSafeRemotePath(req.body?.remoteBasePath || '', 'remoteBasePath');
    const batchPath = `${safeRemoteBase}/jobs/${batchId}`;

    const cleanupAndDelete = `
pkill -f ${bashQuote(`/jobs/${batchId}/`)} 2>/dev/null || true
if [ -d ${bashQuote(`${batchPath}/Targets`)} ]; then
  for f in ${bashQuote(`${batchPath}/Targets`)}/*.txt; do
    [ -e "$f" ] || continue
    head_base=$(grep -m1 " VH" "$f" 2>/dev/null | awk '{print $1}')
    if [ -n "$head_base" ]; then
      tid=$(echo "000000001_\${head_base}_Parental_Murine" | awk -F'_' '{print $2"_"$3}')
      if [ -n "$tid" ]; then
        squeue -h -u "$USER" -o "%i %j" 2>/dev/null | awk -v pat="$tid" '$2 ~ /^(AF3MSA_|AF3Fold_)/ && index($2, pat) > 0 {print $1}' | xargs -r scancel 2>/dev/null || true
      fi
    fi
  done
fi
rm -rf ${bashQuote(batchPath)}
`;
    await withSSH(async (ssh) => {
      await execSSH(ssh, cleanupAndDelete);
    });
    invalidateWordPreviewCache(batchId);
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

app.delete('/api/jobs/:batchId/delete/:targetName', async (req, res) => {
  try {
    const batchId = assertSafeIdentifier(req.params.batchId, 'batchId');
    const targetName = assertSafeIdentifier(req.params.targetName, 'targetName');
    const safeRemoteBase = assertSafeRemotePath(req.body?.remoteBasePath || '', 'remoteBasePath');
    const batchPath = `${safeRemoteBase}/jobs/${batchId}`;
    const targetTxt = `${batchPath}/Targets/${targetName}.txt`;

    const cleanupTarget = `
pkill -f ${bashQuote(`${batchId}/Targets/${targetName}`)} 2>/dev/null || true
pkill -f ${bashQuote(`input.txt ${targetName}`)} 2>/dev/null || true
if [ -f ${bashQuote(targetTxt)} ]; then
  head_base=$(grep -m1 " VH" ${bashQuote(targetTxt)} 2>/dev/null | awk '{print $1}')
  if [ -n "$head_base" ]; then
    tid=$(echo "000000001_\${head_base}_Parental_Murine" | awk -F'_' '{print $2"_"$3}')
    if [ -n "$tid" ]; then
      squeue -h -u "$USER" -o "%i %j" 2>/dev/null | awk -v pat="$tid" '$2 ~ /^(AF3MSA_|AF3Fold_)/ && index($2, pat) > 0 {print $1}' | xargs -r scancel 2>/dev/null || true
    fi
  fi
fi
rm -rf ${bashQuote(`${batchPath}/Targets/${targetName}`)} ${bashQuote(targetTxt)} ${bashQuote(`${batchPath}/Mutation/${targetName}_mutation_sites.txt`)}
`;
    await withSSH(async (ssh) => {
      await execSSH(ssh, cleanupTarget);
    });
    invalidateWordPreviewCache(batchId, targetName);
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ==================== Remote Results Reader (Dashboard & Dreamteam CSV) ====================

app.get('/api/jobs/:batchId/results/:targetName', async (req, res) => {
  try {
    const batchId = assertSafeIdentifier(req.params.batchId, 'batchId');
    const targetName = assertSafeIdentifier(req.params.targetName, 'targetName');
    const safeRemoteBase = assertSafeRemotePath(String(req.query.remoteBasePath || ''), 'remoteBasePath');
    const tdir = `${safeRemoteBase}/jobs/${batchId}/Targets/${targetName}`;

    let dashboardCsv = '';
    let dreamteamCsv = '';
    let reportTxt = '';
    let hasOrigBackup = false;
    let hasWordReport = false;
    let availableStage3Pdbs: string[] = [];

    await withSSH(async (ssh) => {
      // Use JumpServer-safe SFTP/chunked-Base64 reader for potentially multi-MB CSVs and reports
      dashboardCsv = await readRemoteTextFileSafe(
        ssh,
        `${tdir}/${targetName}_ultimate_af3_full_report_dashboard.csv`,
        80 * 1024 * 1024
      );
      dreamteamCsv = await readRemoteTextFileSafe(
        ssh,
        `${tdir}/${targetName}_top_dreamteam_report.csv`,
        40 * 1024 * 1024
      );
      reportTxt = await readRemoteTextFileSafe(
        ssh,
        `${tdir}/stage1_antibody_analysis_report_final.txt`,
        10 * 1024 * 1024
      );

      const d4 = await execSSH(
        ssh,
        `([ -s ${bashQuote(`${tdir}/${targetName}_top_dreamteam_report.orig.csv`)} ] && echo "ORIG_OK" || true); ([ -s ${bashQuote(`${tdir}/${targetName}_Humanization_Report.docx`)} ] || [ -s ${bashQuote(`${tdir}/${targetName}_antibody_humanization_report.docx`)} ] && echo "DOCX_OK" || true)`
      );
      hasOrigBackup = d4.out.includes('ORIG_OK');
      hasWordReport = d4.out.includes('DOCX_OK');

      const d5 = await execSSH(
        ssh,
        `ls -1 ${bashQuote(`${tdir}/stage3_af3_final_pdb`)}/*.pdb 2>/dev/null | xargs -r -n1 basename || true`
      );
      availableStage3Pdbs = d5.out
        .split('\n')
        .map((s) => s.trim())
        .filter((s) => /^[A-Za-z0-9._-]+\.pdb$/i.test(s));
    });

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      dashboardCsv,
      dreamteamCsv,
      reportTxt,
      hasOrigBackup,
      hasWordReport,
      availableStage3Pdbs,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

// ==================== Curated Dreamteam CSV -> Regenerate Word Report (18 Script) ====================

app.post('/api/jobs/:batchId/regenerate-word/:targetName', async (req, res) => {
  try {
    const batchId = assertSafeIdentifier(req.params.batchId, 'batchId');
    const targetName = assertSafeIdentifier(req.params.targetName, 'targetName');
    const { remoteBasePath, toolchain, csvContent, fastaContent, syncFasta } = req.body as {
      remoteBasePath: string;
      toolchain: ToolchainSettings;
      csvContent: string;
      fastaContent?: string;
      syncFasta?: boolean;
    };

    if (!csvContent || typeof csvContent !== 'string' || !csvContent.trim()) {
      return res.status(400).json({ error: '删减后的 CSV 内容不能为空' });
    }

    const safeRemoteBase = assertSafeRemotePath(remoteBasePath, 'remoteBasePath');
    const safeScriptDir = assertSafeRemotePath(toolchain?.scriptDir || '', 'scriptDir');
    const safeCondaProfile = assertSafeRemotePath(toolchain?.condaProfile || '', 'condaProfile');
    const safeEnvAntibody = assertSafeIdentifier(toolchain?.envAntibody || 'antibody', 'envAntibody');
    const safeImgtDir = assertSafeRemotePath(toolchain?.imgtDbDir || '', 'imgtDbDir');

    const tdir = `${safeRemoteBase}/jobs/${batchId}/Targets/${targetName}`;
    const csvPath = `${tdir}/${targetName}_top_dreamteam_report.csv`;
    const origCsvPath = `${tdir}/${targetName}_top_dreamteam_report.orig.csv`;
    const fastaPath = `${tdir}/${targetName}_top_dreamteam_for_synthesis.fasta`;
    const origFastaPath = `${tdir}/${targetName}_top_dreamteam_for_synthesis.orig.fasta`;
    const reportTxtPath = `${tdir}/stage1_antibody_analysis_report_final.txt`;
    const outputDocxPath = `${tdir}/${targetName}_Humanization_Report.docx`;

    let runOutput = '';

    await withSSH(async (ssh) => {
      const checkDir = await execSSH(ssh, `[ -d ${bashQuote(tdir)} ] && echo "OK" || echo "MISSING"`);
      if (checkDir.out.trim() !== 'OK') {
        throw new Error(`远程靶点目录不存在: ${targetName}`);
      }

      // Preserve original _top_dreamteam_report.csv once before first overwrite
      await execSSH(
        ssh,
        `[ -s ${bashQuote(origCsvPath)} ] || ( [ -s ${bashQuote(csvPath)} ] && cp ${bashQuote(csvPath)} ${bashQuote(origCsvPath)} || true )`
      );
      await uploadContentViaSsh(ssh, csvPath, csvContent);

      if (syncFasta && fastaContent && fastaContent.trim()) {
        await execSSH(
          ssh,
          `[ -s ${bashQuote(origFastaPath)} ] || ( [ -s ${bashQuote(fastaPath)} ] && cp ${bashQuote(fastaPath)} ${bashQuote(origFastaPath)} || true )`
        );
        await uploadContentViaSsh(ssh, fastaPath, fastaContent);
      }

      // Run 18_generate_word_report.py synchronously (typically completes in 3-15 seconds)
      const regenCmd = [
        `set -e`,
        `cd ${bashQuote(tdir)}`,
        `if [ -f "./pipeline.env" ]; then source "./pipeline.env"; fi`,
        `SCRIPT_DIR=${bashQuote(safeScriptDir)}`,
        `CONDA_PROFILE=${bashQuote(safeCondaProfile)}`,
        `ENV_ANTIBODY=${bashQuote(safeEnvAntibody)}`,
        `IMGT_DB_DIR=${bashQuote(safeImgtDir)}`,
        `source "$CONDA_PROFILE"`,
        `conda activate "$ENV_ANTIBODY"`,
        `python "$SCRIPT_DIR/18_generate_word_report.py" --csv_file ${bashQuote(csvPath)} --report_txt ${bashQuote(reportTxtPath)} --imgt_dir "$IMGT_DB_DIR" --output_docx ${bashQuote(outputDocxPath)}`,
        `[ -s ${bashQuote(outputDocxPath)} ] || { echo "ERROR: Word output file empty or missing" >&2; exit 1; }`,
      ].join(' && ');

      const result = await execSSH(ssh, regenCmd, undefined, 180000);
      runOutput = `${result.out}\n${result.errOut}`.trim();
      if (result.code !== 0) {
        throw new Error(`重新生成 Word 报告失败 (code=${result.code}): ${runOutput.slice(-600)}`);
      }
    });

    invalidateWordPreviewCache(batchId, targetName);

    res.json({
      success: true,
      outputDocx: `${targetName}_Humanization_Report.docx`,
      log: runOutput,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || '重新生成 Word 报告失败' });
  }
});

app.post('/api/jobs/:batchId/restore-dreamteam/:targetName', async (req, res) => {
  try {
    const batchId = assertSafeIdentifier(req.params.batchId, 'batchId');
    const targetName = assertSafeIdentifier(req.params.targetName, 'targetName');
    const safeRemoteBase = assertSafeRemotePath(req.body?.remoteBasePath || '', 'remoteBasePath');
    const tdir = `${safeRemoteBase}/jobs/${batchId}/Targets/${targetName}`;
    const csvPath = `${tdir}/${targetName}_top_dreamteam_report.csv`;
    const origCsvPath = `${tdir}/${targetName}_top_dreamteam_report.orig.csv`;
    const fastaPath = `${tdir}/${targetName}_top_dreamteam_for_synthesis.fasta`;
    const origFastaPath = `${tdir}/${targetName}_top_dreamteam_for_synthesis.orig.fasta`;

    await withSSH(async (ssh) => {
      const check = await execSSH(ssh, `[ -s ${bashQuote(origCsvPath)} ] && echo "YES" || echo "NO"`);
      if (check.out.trim() !== 'YES') {
        throw new Error('未找到原始备份文件 (.orig.csv)');
      }
      await execSSH(ssh, `cp ${bashQuote(origCsvPath)} ${bashQuote(csvPath)}`);
      await execSSH(ssh, `[ -s ${bashQuote(origFastaPath)} ] && cp ${bashQuote(origFastaPath)} ${bashQuote(fastaPath)} || true`);
    });

    invalidateWordPreviewCache(batchId, targetName);
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ error: error.message || '恢复原始名单失败' });
  }
});

// ==================== Streaming Downloads (Single Target & Batch Deliverables Bundle) ====================

app.get('/api/jobs/:batchId/download/:targetName', async (req, res) => {
  try {
    req.setTimeout(0);
    res.setTimeout(0);
    const batchId = assertSafeIdentifier(req.params.batchId, 'batchId');
    const targetName = assertSafeIdentifier(req.params.targetName, 'targetName');
    const safeRemoteBase = assertSafeRemotePath(String(req.query.remoteBasePath || ''), 'remoteBasePath');
    const downloadType = String(req.query.type || 'results');
    const tdir = `${safeRemoteBase}/jobs/${batchId}/Targets/${targetName}`;

    await withSSH(async (ssh) => {
      if (downloadType === 'docx') {
        const primary = `${tdir}/${targetName}_Humanization_Report.docx`;
        const fallback = `${tdir}/${targetName}_antibody_humanization_report.docx`;
        const check = await execSSH(
          ssh,
          `if [ -s ${bashQuote(primary)} ]; then echo ${bashQuote(primary)}; elif [ -s ${bashQuote(fallback)} ]; then echo ${bashQuote(fallback)}; fi`
        );
        const targetFile = check.out.trim();
        if (!targetFile) {
          res.status(404).send('Word 报告尚未生成');
          return;
        }
        const { buffer } = await readRemoteBinaryFile(ssh, targetFile, {
          maxBytes: 150 * 1024 * 1024,
          requireZip: true,
        });
        res.setHeader('Content-Disposition', `attachment; filename="${targetName}_Humanization_Report.docx"`);
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        );
        res.setHeader('Content-Length', String(buffer.length));
        res.setHeader('Cache-Control', 'no-store');
        res.send(buffer);
        return;
      }

      if (downloadType === 'dreamteam_csv' || downloadType === 'dashboard_csv') {
        const fileName =
          downloadType === 'dreamteam_csv'
            ? `${targetName}_top_dreamteam_report.csv`
            : `${targetName}_ultimate_af3_full_report_dashboard.csv`;
        const csvFilePath = `${tdir}/${fileName}`;
        const check = await execSSH(ssh, `[ -s ${bashQuote(csvFilePath)} ] && echo "YES" || echo "NO"`);
        if (check.out.trim() !== 'YES') {
          res.status(404).send(`文件 ${fileName} 尚未生成`);
          return;
        }
        const { buffer } = await readRemoteBinaryFile(ssh, csvFilePath, {
          maxBytes: 100 * 1024 * 1024,
        });
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Length', String(buffer.length));
        res.setHeader('Cache-Control', 'no-store');
        res.send(buffer);
        return;
      }

      if (downloadType === 'fasta') {
        const fastaPath = `${tdir}/${targetName}_top_dreamteam_for_synthesis.fasta`;
        const check = await execSSH(ssh, `[ -s ${bashQuote(fastaPath)} ] && echo "YES" || echo "NO"`);
        if (check.out.trim() !== 'YES') {
          res.status(404).send('FASTA 序列文件尚未生成');
          return;
        }
        const { buffer } = await readRemoteBinaryFile(ssh, fastaPath, {
          maxBytes: 50 * 1024 * 1024,
        });
        res.setHeader('Content-Disposition', `attachment; filename="${targetName}_top_dreamteam_for_synthesis.fasta"`);
        res.setHeader('Content-Type', 'text/plain; charset=utf-8');
        res.setHeader('Content-Length', String(buffer.length));
        res.setHeader('Cache-Control', 'no-store');
        res.send(buffer);
        return;
      }

      if (downloadType !== 'all') {
        // JumpServer-safe verified deliverables bundle: pack to temp .tar.gz, gzip -t verify, pull via SFTP/chunked-Base64
        const archiveBuf = await readRemoteArchiveViaTempFile(
          ssh,
          (tmpTar) =>
            `cd ${bashQuote(tdir)} && LIST=$(mktemp) && trap 'rm -f "$LIST"' EXIT && find . -maxdepth 2 -type f \\( -name "*.docx" -o -name "*_dashboard.csv" -o -name "*_top_dreamteam*" -o -name "*_ultimate_af3_full_report.csv" -o -name "stage1_antibody_analysis_report_final.txt" -o -name "pipeline.env" \\) > "$LIST" && [ -s "$LIST" ] && tar -czf ${bashQuote(tmpTar)} -T "$LIST"`,
          180 * 1024 * 1024
        );
        res.setHeader('Content-Disposition', `attachment; filename="${targetName}_deliverables.tar.gz"`);
        res.setHeader('Content-Type', 'application/gzip');
        res.setHeader('Content-Length', String(archiveBuf.length));
        res.setHeader('Cache-Control', 'no-store');
        res.send(archiveBuf);
        return;
      }

      res.setHeader('Content-Disposition', `attachment; filename="${targetName}_all.tar.gz"`);
      res.setHeader('Content-Type', 'application/gzip');
      res.setHeader('Cache-Control', 'no-store');
      res.flushHeaders();

      const tarCmd = `cd ${bashQuote(tdir)} && tar -czf - .`;

      await new Promise<void>((resolve, reject) => {
        ssh.exec(tarCmd, (err, stream) => {
          if (err) return reject(err);
          stream.stderr.resume();
          const onClientClose = () => {
            try {
              stream.close();
            } catch {
              // ignore
            }
          };
          req.on('close', onClientClose);
          stream.pipe(res);
          stream.on('close', () => {
            req.off('close', onClientClose);
            resolve();
          });
          stream.on('error', (streamErr: Error) => {
            req.off('close', onClientClose);
            reject(streamErr);
          });
        });
      });
    });
  } catch (error: any) {
    if (!res.headersSent) res.status(500).send(error.message);
  }
});

app.get('/api/jobs/:batchId/download', async (req, res) => {
  try {
    req.setTimeout(0);
    res.setTimeout(0);
    const batchId = assertSafeIdentifier(req.params.batchId, 'batchId');
    const safeRemoteBase = assertSafeRemotePath(String(req.query.remoteBasePath || ''), 'remoteBasePath');
    const downloadType = String(req.query.type || 'deliverables');
    const batchPath = `${safeRemoteBase}/jobs/${batchId}`;

    await withSSH(async (ssh) => {
      const check = await execSSH(ssh, `[ -d ${bashQuote(batchPath)} ] && echo "YES" || echo "NO"`);
      if (check.out.trim() !== 'YES') {
        res.status(404).send('批次目录不存在');
        return;
      }

      if (downloadType !== 'all') {
        const archiveBuf = await readRemoteArchiveViaTempFile(
          ssh,
          (tmpTar) =>
            `cd ${bashQuote(batchPath)} && LIST=$(mktemp) && trap 'rm -f "$LIST"' EXIT && find . -maxdepth 3 -type f \\( -name "*.docx" -o -name "*_top_dreamteam_for_synthesis.fasta" -o -name "*_top_dreamteam_report.csv" -o -name "*_dashboard.csv" -o -name "stage1_antibody_analysis_report_final.txt" -o -name "batch_manifest.json" \\) > "$LIST" && [ -s "$LIST" ] && tar -czf ${bashQuote(tmpTar)} -T "$LIST"`,
          220 * 1024 * 1024
        );
        res.setHeader('Content-Disposition', `attachment; filename="${batchId}_deliverables.tar.gz"`);
        res.setHeader('Content-Type', 'application/gzip');
        res.setHeader('Content-Length', String(archiveBuf.length));
        res.setHeader('Cache-Control', 'no-store');
        res.send(archiveBuf);
        return;
      }

      res.setHeader('Content-Disposition', `attachment; filename="${batchId}_all.tar.gz"`);
      res.setHeader('Content-Type', 'application/gzip');
      res.setHeader('Cache-Control', 'no-store');
      res.flushHeaders();

      const tarCmd = `cd ${bashQuote(batchPath)} && tar -czf - .`;

      await new Promise<void>((resolve, reject) => {
        ssh.exec(tarCmd, (err, stream) => {
          if (err) return reject(err);
          stream.stderr.resume();
          const onClientClose = () => {
            try {
              stream.close();
            } catch {
              // ignore
            }
          };
          req.on('close', onClientClose);
          stream.pipe(res);
          stream.on('close', () => {
            req.off('close', onClientClose);
            resolve();
          });
          stream.on('error', (streamErr: Error) => {
            req.off('close', onClientClose);
            reject(streamErr);
          });
        });
      });
    });
  } catch (error: any) {
    if (!res.headersSent) res.status(500).send(error.message);
  }
});

// ==================== Remote Word (.docx) Online Preview & PDB Superposition ====================

function sanitizePdbFilename(raw?: string): string | null {
  if (!raw) return null;
  const base = raw.split(/[/\\]/).pop()?.trim() || '';
  if (!base || base.includes('..') || !/^[A-Za-z0-9._-]+\.pdb$/i.test(base)) {
    return null;
  }
  return base;
}

// Serve extracted Word embedded figures as lightweight binary assets (avoids multi-MB base64 JSON payloads)
app.get('/api/word-media/:mediaKey', (req, res) => {
  const asset = getWordMediaAsset(String(req.params.mediaKey || ''));
  if (!asset) {
    return res.status(404).send('Figure not found or expired — click Refresh Preview');
  }
  res.setHeader('Content-Type', asset.mime);
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(asset.buffer);
});

// Direct local .docx preview upload (up to 60 MB, binary stream, zero disk persistence)
app.post(
  '/api/word-preview/upload',
  express.raw({ type: '*/*', limit: '60mb' }),
  async (req, res) => {
    try {
      const rawBuf = req.body;
      if (!Buffer.isBuffer(rawBuf) || rawBuf.length < 32) {
        return res.status(400).json({ error: '无效的 .docx 文件内容' });
      }
      const rawName = String(req.headers['x-file-name'] || 'Uploaded_Report.docx');
      const safeName = decodeURIComponent(rawName).replace(/[/\\]/g, '').slice(0, 180) || 'Uploaded_Report.docx';
      const doc = await parseDocxBuffer(rawBuf, safeName);
      res.setHeader('Cache-Control', 'no-store');
      res.json(doc);
    } catch (error: any) {
      res.status(500).json({ error: error.message || '本地 Word 报告解析失败' });
    }
  }
);

app.get('/api/jobs/:batchId/word-preview/:targetName', async (req, res) => {
  try {
    req.setTimeout(0);
    res.setTimeout(0);
    const batchId = assertSafeIdentifier(req.params.batchId, 'batchId');
    const targetName = assertSafeIdentifier(req.params.targetName, 'targetName');
    const safeRemoteBase = assertSafeRemotePath(String(req.query.remoteBasePath || ''), 'remoteBasePath');
    const tdir = `${safeRemoteBase}/jobs/${batchId}/Targets/${targetName}`;

    const primary = `${tdir}/${targetName}_Humanization_Report.docx`;
    const fallback = `${tdir}/${targetName}_antibody_humanization_report.docx`;

    let buf: Buffer = Buffer.alloc(0);
    let resolvedFileName = `${targetName}_Humanization_Report.docx`;
    let cachedDoc: any = null;
    let cacheKey = '';

    await withSSH(async (ssh) => {
      const check = await execSSH(
        ssh,
        `if [ -s ${bashQuote(primary)} ]; then echo ${bashQuote(primary)}; elif [ -s ${bashQuote(fallback)} ]; then echo ${bashQuote(fallback)}; fi`,
        undefined,
        15000
      );
      const targetFile = check.out.trim();
      if (!targetFile) {
        throw new Error('WORD_NOT_FOUND');
      }
      resolvedFileName = path.posix.basename(targetFile);

      // Quick stat check to hit parsed preview cache when remote file hasn't changed
      const statRes = await execSSH(
        ssh,
        `stat -c '%s %Y' ${bashQuote(targetFile)} 2>/dev/null || echo ""`,
        undefined,
        15000
      );
      const statSig = statRes.out.trim();
      if (statSig) {
        cacheKey = `${batchId}:${targetName}:${resolvedFileName}:${statSig}`;
        const hit = getCachedRemoteWordPreview(cacheKey);
        if (hit) {
          cachedDoc = hit;
          return;
        }
      }

      const transfer = await readRemoteBinaryFile(ssh, targetFile, {
        maxBytes: 60 * 1024 * 1024,
        requireZip: true,
      });
      buf = transfer.buffer;
      if (!cacheKey) {
        cacheKey = `${batchId}:${targetName}:${resolvedFileName}:${transfer.size}:${transfer.mtime}`;
      }
    });

    if (cachedDoc) {
      res.setHeader('Cache-Control', 'no-store');
      return res.json(cachedDoc);
    }

    const doc = await parseDocxBuffer(buf, resolvedFileName);
    if (cacheKey) {
      setCachedRemoteWordPreview(cacheKey, doc);
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(doc);
  } catch (error: any) {
    if (error.message === 'WORD_NOT_FOUND') {
      return res.status(404).json({ error: '远程 Word 报告尚未生成' });
    }
    res.status(500).json({ error: error.message || '解析远程 Word 报告失败' });
  }
});

app.get('/api/jobs/:batchId/pdb/:targetName', async (req, res) => {
  try {
    const batchId = assertSafeIdentifier(req.params.batchId, 'batchId');
    const targetName = assertSafeIdentifier(req.params.targetName, 'targetName');
    const safeRemoteBase = assertSafeRemotePath(String(req.query.remoteBasePath || ''), 'remoteBasePath');
    const tdir = `${safeRemoteBase}/jobs/${batchId}/Targets/${targetName}`;

    const predictFile = sanitizePdbFilename(String(req.query.predictFile || ''));
    const templateFile = sanitizePdbFilename(String(req.query.templateFile || ''));
    const rawCleanNo = String(req.query.cleanNo || '').replace(/[^0-9]/g, '').slice(0, 12);

    const stageDirs = ['stage3_af3_final_pdb', 'stage2_af3_final_pdb', 'stage1_af3_final_pdb'];

    let parentalPdb = '';
    let candidatePdb = '';
    let parentalFile = '';
    let candidateFile = '';
    let sourceStage = '';

    await withSSH(async (ssh) => {
      // Find Parental PDB inside stage3 -> stage2 -> stage1
      const findParentalLines: string[] = [];
      for (const sd of stageDirs) {
        if (templateFile) {
          findParentalLines.push(`[ -s ${bashQuote(`${tdir}/${sd}/${templateFile}`)} ] && echo "${sd}/${templateFile}"`);
        }
        findParentalLines.push(
          `ls ${bashQuote(`${tdir}/${sd}`)}/*Parental_Murine*.pdb 2>/dev/null | head -n 1 | sed "s|^${tdir}/||"`
        );
      }
      const pCheck = await execSSH(
        ssh,
        `for p in $( (${findParentalLines.join('; ')}) | grep -E '\\.pdb$' | head -n 1 ); do echo "$p"; done`
      );
      const pRel = pCheck.out.trim();
      if (!pRel || pRel.includes('..')) {
        throw new Error('远程靶点目录中未找到 Parental_Murine 模板 PDB');
      }

      // Find Candidate PDB inside stage3 -> stage2 -> stage1
      const findCandLines: string[] = [];
      for (const sd of stageDirs) {
        if (predictFile) {
          findCandLines.push(`[ -s ${bashQuote(`${tdir}/${sd}/${predictFile}`)} ] && echo "${sd}/${predictFile}"`);
        }
        if (rawCleanNo) {
          findCandLines.push(
            `ls ${bashQuote(`${tdir}/${sd}`)}/${rawCleanNo}_*.pdb 2>/dev/null | head -n 1 | sed "s|^${tdir}/||"`
          );
        }
      }
      const cCheck = await execSSH(
        ssh,
        `for p in $( (${findCandLines.join('; ')}) | grep -E '\\.pdb$' | head -n 1 ); do echo "$p"; done`
      );
      const cRel = cCheck.out.trim();
      if (!cRel || cRel.includes('..')) {
        throw new Error('远程靶点目录中未找到对应候选体的 PDB 结构文件');
      }

      const [pStage, pBase] = pRel.split('/');
      const [cStage, cBase] = cRel.split('/');
      if (!stageDirs.includes(pStage) || !stageDirs.includes(cStage)) {
        throw new Error('PDB 路径超出允许的 stage 目录范围');
      }
      const safePBase = sanitizePdbFilename(pBase);
      const safeCBase = sanitizePdbFilename(cBase);
      if (!safePBase || !safeCBase) {
        throw new Error('无效的 PDB 文件名');
      }

      parentalFile = safePBase;
      candidateFile = safeCBase;
      sourceStage = cStage;

      // Use JumpServer-safe SFTP/chunked-Base64 reader so multi-hundred-KB PDB files never get truncated
      parentalPdb = await readRemoteTextFileSafe(ssh, `${tdir}/${pStage}/${safePBase}`, 20 * 1024 * 1024);
      if (pStage === cStage && safePBase === safeCBase) {
        candidatePdb = parentalPdb;
      } else {
        candidatePdb = await readRemoteTextFileSafe(ssh, `${tdir}/${cStage}/${safeCBase}`, 20 * 1024 * 1024);
      }
    });

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      parentalPdb,
      candidatePdb,
      parentalFile,
      candidateFile,
      sourceStage,
      isApproximateDemo: false,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || '读取远程 PDB 结构失败' });
  }
});

// ==================== Dual Built-in Real Stage 3 Demo Datasets (VHVL & VHH) ====================

type DemoKey = 'vhvl' | 'vhh';

interface DemoDatasetConfig {
  key: DemoKey;
  targetPrefix: string;
  antibodyType: AntibodyType;
  label: string;
  dir: string;
  pdbDir: string;
}

const DEMO_DATASETS: Record<DemoKey, DemoDatasetConfig> = {
  vhvl: {
    key: 'vhvl',
    targetPrefix: 'Demo_VHVL_mAb01',
    antibodyType: 'VHVL',
    label: 'VHVL · Demo_mAb01 (258 variants)',
    dir: path.resolve(serverDir, 'demo_data', 'Demo_VHVL_mAb01'),
    pdbDir: path.resolve(serverDir, 'demo_data', 'Demo_VHVL_mAb01', 'stage3_af3_final_pdb'),
  },
  vhh: {
    key: 'vhh',
    targetPrefix: 'Demo_VHH_Nb01',
    antibodyType: 'VHH',
    label: 'VHH · Demo_Nb01 (92 variants)',
    dir: path.resolve(serverDir, 'demo_data', 'Demo_VHH_Nb01'),
    pdbDir: path.resolve(serverDir, 'demo_data', 'Demo_VHH_Nb01', 'stage3_af3_final_pdb'),
  },
};

function resolveDemoDataset(rawKey?: unknown): DemoDatasetConfig {
  const k = String(rawKey || 'vhvl').toLowerCase();
  if (k === 'vhh') return DEMO_DATASETS.vhh;
  return DEMO_DATASETS.vhvl;
}

function readConfinedFile(baseDir: string, fileName: string): Buffer | null {
  if (!fileName || fileName.includes('..') || fileName.includes('/') || fileName.includes('\\')) {
    return null;
  }
  const resolved = path.resolve(baseDir, fileName);
  if (!resolved.startsWith(baseDir + path.sep)) return null;
  if (!fs.existsSync(resolved)) return null;
  return fs.readFileSync(resolved);
}

app.get('/api/demo/results', (req, res) => {
  try {
    const ds = resolveDemoDataset(req.query.demo);
    if (!fs.existsSync(ds.dir)) {
      return res.status(404).json({ error: `内置示例数据集未就绪: ${ds.targetPrefix}` });
    }
    const dreamteamBuf = readConfinedFile(ds.dir, `${ds.targetPrefix}_top_dreamteam_report.csv`);
    const dashboardBuf = readConfinedFile(
      ds.dir,
      `${ds.targetPrefix}_ultimate_af3_full_report_dashboard.csv`
    );
    const reportBuf = readConfinedFile(ds.dir, 'stage1_antibody_analysis_report_final.txt');
    const hasWordReport = fs.existsSync(path.resolve(ds.dir, `${ds.targetPrefix}_Humanization_Report.docx`));
    const availableStage3Pdbs = fs.existsSync(ds.pdbDir)
      ? fs
          .readdirSync(ds.pdbDir)
          .filter((f) => /^[A-Za-z0-9._-]+\.pdb$/i.test(f))
          .sort()
      : [];

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      demoKey: ds.key,
      targetPrefix: ds.targetPrefix,
      antibodyType: ds.antibodyType,
      dreamteamCsv: dreamteamBuf ? dreamteamBuf.toString('utf-8') : '',
      dashboardCsv: dashboardBuf ? dashboardBuf.toString('utf-8') : '',
      reportTxt: reportBuf ? reportBuf.toString('utf-8') : '',
      hasOrigBackup: false,
      hasWordReport,
      availableStage3Pdbs,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || '加载示例数据失败' });
  }
});

app.get('/api/demo/word-preview', async (req, res) => {
  try {
    const ds = resolveDemoDataset(req.query.demo);
    const fileName = `${ds.targetPrefix}_Humanization_Report.docx`;
    const buf = readConfinedFile(ds.dir, fileName);
    if (!buf) {
      return res.status(404).json({ error: '示例 Word 报告不存在' });
    }
    const doc = await parseDocxBuffer(buf, fileName);
    res.setHeader('Cache-Control', 'no-store');
    res.json(doc);
  } catch (error: any) {
    res.status(500).json({ error: error.message || '解析示例 Word 报告失败' });
  }
});

app.get('/api/demo/pdb', (req, res) => {
  try {
    const ds = resolveDemoDataset(req.query.demo);
    if (!fs.existsSync(ds.pdbDir)) {
      return res.status(404).json({ error: '示例 Stage 3 PDB 目录不存在' });
    }
    const availableFiles = fs
      .readdirSync(ds.pdbDir)
      .filter((f) => /^[A-Za-z0-9._-]+\.pdb$/i.test(f))
      .sort();

    // Always anchor onto 000000001_*_Parental_Murine.pdb
    const parentalFile =
      availableFiles.find((f) => f.startsWith('000000001_') || f.includes('Parental_Murine')) ||
      availableFiles[0];
    if (!parentalFile) {
      return res.status(404).json({ error: '示例 Stage 3 目录中无可用 PDB 文件' });
    }

    const reqPredict = sanitizePdbFilename(String(req.query.predictFile || ''));
    const reqCleanNo = String(req.query.cleanNo || '').replace(/[^0-9]/g, '').slice(0, 12);
    const reqName = String(req.query.candidateName || '').trim();

    let candidateFile: string | undefined;
    let isApproximateDemo = false;
    let demoNote = '';

    // 1. Exact Stage 3 filename match
    if (reqPredict && availableFiles.includes(reqPredict)) {
      candidateFile = reqPredict;
    }
    // 2. Exact CleanNo prefix match (e.g. 000000014_... or 000000024_...)
    if (!candidateFile && reqCleanNo) {
      candidateFile = availableFiles.find((f) => f.startsWith(`${reqCleanNo}_`));
    }
    // 3. Exact Baseline match (0001 Parental or 0002 Humanized Original)
    if (!candidateFile && reqName) {
      if (reqCleanNo === '000000001' || reqName.endsWith('Parental_Murine')) {
        candidateFile = parentalFile;
      } else if (
        reqCleanNo === '000000002' ||
        reqName.endsWith('VH_Humanized_Original_VL_Humanized_Original') ||
        reqName.endsWith('Humanized_Original')
      ) {
        candidateFile = availableFiles.find(
          (f) => f.startsWith('000000002_') || f.includes('Humanized_Original')
        );
      }
    }
    // 4. Transparent Stage 3 proxy fallback only for unbundled rows in the demo archive
    if (!candidateFile) {
      isApproximateDemo = true;
      const mutTokens = reqName.match(/[A-Z]\d+[A-Z]/g) || [];
      let bestFile: string | undefined;
      let bestOverlap = -1;
      for (const f of availableFiles) {
        if (f === parentalFile || f.startsWith('000000002_')) continue;
        const overlap = mutTokens.reduce((acc, tok) => acc + (f.includes(`_${tok}_`) || f.includes(`_${tok}.pdb`) ? 1 : 0), 0);
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          bestFile = f;
        }
      }
      candidateFile = bestFile || availableFiles.find((f) => f !== parentalFile) || parentalFile;
      demoNote = `Demo 精简示例包内共随附 ${availableFiles.length} 个真实 Stage 3 PDB（带 "S3 PDB" 徽标的候选可 100% 精确加载）；当前变体以共享最多回复突变的同批 Stage 3 结构（${candidateFile}）近似预览，连接远程 HPC 时将自动精确加载全部变体的 Stage 3 PDB。`;
    }

    const pBuf = readConfinedFile(ds.pdbDir, parentalFile);
    const cBuf = readConfinedFile(ds.pdbDir, candidateFile);
    if (!pBuf || !cBuf) {
      return res.status(404).json({ error: '读取示例 Stage 3 PDB 文件失败' });
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json({
      parentalPdb: pBuf.toString('utf-8'),
      candidatePdb: cBuf.toString('utf-8'),
      parentalFile,
      candidateFile,
      sourceStage: 'stage3_af3_final_pdb',
      isApproximateDemo,
      demoNote,
    });
  } catch (error: any) {
    res.status(500).json({ error: error.message || '加载示例 PDB 失败' });
  }
});

app.get('/api/demo/download/:type', (req, res) => {
  try {
    const ds = resolveDemoDataset(req.query.demo);
    const fileType = String(req.params.type || '');
    const map: Record<string, { fileName: string; contentType: string }> = {
      docx: {
        fileName: `${ds.targetPrefix}_Humanization_Report.docx`,
        contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      },
      dreamteam_csv: {
        fileName: `${ds.targetPrefix}_top_dreamteam_report.csv`,
        contentType: 'text/csv; charset=utf-8',
      },
      dashboard_csv: {
        fileName: `${ds.targetPrefix}_ultimate_af3_full_report_dashboard.csv`,
        contentType: 'text/csv; charset=utf-8',
      },
      fasta: {
        fileName: `${ds.targetPrefix}_top_dreamteam_for_synthesis.fasta`,
        contentType: 'text/plain; charset=utf-8',
      },
    };

    const entry = map[fileType];
    if (!entry) {
      return res.status(400).send('不支持的示例下载类型');
    }
    const buf = readConfinedFile(ds.dir, entry.fileName);
    if (!buf) {
      return res.status(404).send('示例文件不存在');
    }
    res.setHeader('Content-Disposition', `attachment; filename="${entry.fileName}"`);
    res.setHeader('Content-Type', entry.contentType);
    res.setHeader('Content-Length', String(buf.length));
    res.setHeader('Cache-Control', 'no-store');
    res.send(buf);
  } catch (error: any) {
    res.status(500).send(error.message || '下载示例文件失败');
  }
});

// ==================== Vite Dev / Production Server ====================

async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(serverDir, 'dist');
    app.use(express.static(distPath));
    app.get('*all', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AbHumanize Studio server running on http://localhost:${PORT}`);
  });
}

startServer();
