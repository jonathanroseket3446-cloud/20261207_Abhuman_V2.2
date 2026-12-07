import { toast } from 'sonner';

function parseFilenameFromDisposition(header: string | null, fallbackName: string): string {
  if (!header) return fallbackName;
  const utf8Match = header.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].trim());
    } catch {
      return utf8Match[1].trim();
    }
  }
  const plainMatch = header.match(/filename="?([^";]+)"?/i);
  if (plainMatch?.[1]) return plainMatch[1].trim();
  return fallbackName;
}

/**
 * Verified file download with HTTP status checking, Content-Length completeness verification,
 * and toast status feedback (prevents browsers from silently saving 404/500 error responses as .docx/.csv).
 */
export async function downloadVerifiedFile(
  url: string,
  fallbackName: string,
  label = '文件'
): Promise<boolean> {
  const toastId = toast.loading(`正在校验并下载 ${label}…`);
  try {
    const res = await fetch(url, { cache: 'no-store' });
    if (!res.ok) {
      let errMsg = `HTTP ${res.status}`;
      try {
        const text = (await res.text()).trim();
        if (text) {
          try {
            const parsed = JSON.parse(text);
            errMsg = parsed.error || parsed.message || text.slice(0, 220);
          } catch {
            errMsg = text.slice(0, 220);
          }
        }
      } catch {
        // ignore body read error
      }
      throw new Error(errMsg);
    }

    const expectedLenHeader = res.headers.get('Content-Length');
    const expectedLen = expectedLenHeader ? Number(expectedLenHeader) : 0;
    const blob = await res.blob();

    if (blob.size === 0) {
      throw new Error('下载结果为空（0 字节），请重试或检查远端文件状态。');
    }
    if (Number.isFinite(expectedLen) && expectedLen > 0 && blob.size !== expectedLen) {
      throw new Error(
        `下载字节数不完整 (${blob.size} / ${expectedLen} B)，网络连接可能已中断，请重试。`
      );
    }

    const fileName = parseFilenameFromDisposition(res.headers.get('Content-Disposition'), fallbackName);
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 15000);

    const sizeMb =
      blob.size >= 1024 * 1024
        ? `${(blob.size / (1024 * 1024)).toFixed(2)} MB`
        : `${Math.max(1, Math.round(blob.size / 1024))} KB`;
    toast.success(`已完整下载 ${fileName} (${sizeMb})`, { id: toastId });
    return true;
  } catch (err: any) {
    toast.error(`下载 ${label} 失败：${err?.message || '网络中断'}`, { id: toastId });
    return false;
  }
}

/**
 * Direct streaming download for multi-GB full archives (avoids buffering multi-GB blobs in browser RAM).
 */
export function triggerStreamingArchiveDownload(url: string, label = '全量归档'): void {
  toast.info(`已启动 ${label} 流式打包下载，请在浏览器下载管理器中查看进度。`);
  const a = document.createElement('a');
  a.href = url;
  a.download = '';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
