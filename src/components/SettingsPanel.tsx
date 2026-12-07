import React, { useState } from 'react';
import { BookOpen, Loader2, Plug, RotateCcw, Server, Unplug } from 'lucide-react';
import { toast } from 'sonner';
import { ToolchainSettings } from '../types';
import { DEFAULT_TOOLCHAIN_SETTINGS } from '../utils/defaults';
import type { HelpSectionId } from './HelpPage';
import InfoTooltip from './InfoTooltip';

interface SettingsPanelProps {
  settings: ToolchainSettings;
  sshConnected: boolean;
  sshHostInfo: string | null;
  onChange: (patch: Partial<ToolchainSettings>) => void;
  onConnect: () => Promise<boolean>;
  onDisconnect: () => Promise<void>;
  onOpenHelp?: (section: HelpSectionId) => void;
}

export default function SettingsPanel({
  settings,
  sshConnected,
  sshHostInfo,
  onChange,
  onConnect,
  onDisconnect,
  onOpenHelp,
}: SettingsPanelProps) {
  const [connecting, setConnecting] = useState(false);

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    setConnecting(true);
    try {
      await onConnect();
    } finally {
      setConnecting(false);
    }
  };

  const handleResetPaths = () => {
    onChange({
      remoteBasePath: DEFAULT_TOOLCHAIN_SETTINGS.remoteBasePath,
      scriptDir: DEFAULT_TOOLCHAIN_SETTINGS.scriptDir,
      condaProfile: DEFAULT_TOOLCHAIN_SETTINGS.condaProfile,
      envAntibody: DEFAULT_TOOLCHAIN_SETTINGS.envAntibody,
      envProgen: DEFAULT_TOOLCHAIN_SETTINGS.envProgen,
      envAda: DEFAULT_TOOLCHAIN_SETTINGS.envAda,
      envBiophi: DEFAULT_TOOLCHAIN_SETTINGS.envBiophi,
      oasisDb: DEFAULT_TOOLCHAIN_SETTINGS.oasisDb,
      imgtDbDir: DEFAULT_TOOLCHAIN_SETTINGS.imgtDbDir,
      cpuPartition: DEFAULT_TOOLCHAIN_SETTINGS.cpuPartition,
      cooldownSeconds: DEFAULT_TOOLCHAIN_SETTINGS.cooldownSeconds,
    });
    toast.success('Remote HPC toolchain paths restored to defaults (SSH credentials kept).');
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="tech-card tech-accent-bar rounded-2xl p-6 flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-3xl">
          <p className="studio-kicker">
            On-Demand SSH2 · Auto SFTP / Chunked Base64 Fallback · Zero Remote Daemon
          </p>
          <h1 className="studio-page-title text-2xl mt-1">
            HPC Cluster Connection &amp; Toolchain Configuration
          </h1>
          <p className="text-sm text-slate-700 mt-1 leading-relaxed">
            Direct on-demand ssh2 short connections to your HPC login node or JumpServer bastion — zero remote daemon deployment, invoking your existing 01–18 scripts untouched.
          </p>
        </div>
        {onOpenHelp && (
          <button
            type="button"
            onClick={() => onOpenHelp('settings')}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-[13px] font-semibold text-slate-700 bg-white border border-slate-300 hover:border-blue-400 hover:text-blue-700 rounded-lg shadow-2xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title="Open Cluster SSH & Bastion Transfer Guide"
          >
            <BookOpen className="w-3.5 h-3.5 text-blue-600" />
            Guide
          </button>
        )}
      </div>

      {/* SSH Connection Section */}
      <form
        onSubmit={handleConnect}
        className="tech-card rounded-2xl p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200/85">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-blue-600" />
            <h2 className="text-[15px] font-bold text-slate-950">SSH Login Node</h2>
            <InfoTooltip
              title="按需短连接 SSH 与自适应安全传输引擎（SFTP 优先 / Base64 自动降级）"
              meaning="采用按需建立短连接（ssh2）访问 HPC 登录节点或企业 JumpServer 堡垒机，无需在远端常驻守护进程，直接安全调度您的抗体人源化流程。"
              method="• 密码仅暂存于后端 Node.js 内存中，绝不写入浏览器 localStorage。\n• 连接时会在独立探测会话中自动检测 SFTP 是否可用并按主机缓存结果：支持时优先走 SFTP；若堡垒机禁用 SFTP，则自动记住并直接切换为 128/256 KB 分块纯 ASCII Base64 + 精确 stat 字节核验通道（后续读写 0 等待、不中断当前会话）。"
              recommended="点击 Connect & Verify 会自动检测主机连通性、SCRIPT_DIR 路径、squeue 可用性以及最佳文件传输模式。"
            />
          </div>
          <div className="text-[13px] font-mono tabular-nums">
            {sshConnected ? (
              <span className="text-emerald-700 font-bold">
                ● Connected {sshHostInfo ? `· ${sshHostInfo}` : ''}
              </span>
            ) : (
              <span className="text-slate-600 font-medium">○ Disconnected</span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <label className="block space-y-1.5 md:col-span-2">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-semibold text-slate-800">SSH Host</span>
              <InfoTooltip
                title="HPC 登录节点地址 (SSH Host)"
                meaning="高性能计算集群的登录节点 IP 地址或域名，用于按需下发 Slurm 作业与拉取阶段结果。"
                example="10.0.0.100 或 login.hpc.local"
              />
            </div>
            <input
              type="text"
              value={settings.sshHost}
              onChange={(e) => onChange({ sshHost: e.target.value })}
              placeholder="e.g. 10.0.0.100 or login.cluster.local"
              className="w-full px-3 py-2 text-sm font-mono text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
            />
          </label>
          <label className="block space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-semibold text-slate-800">Port</span>
              <InfoTooltip
                title="SSH 通信端口 (Port)"
                meaning="登录节点 SSH 服务监听端口号，默认标准端口为 22；若通过跳板或自定义端口映射请填写对应数值。"
              />
            </div>
            <input
              type="text"
              value={settings.sshPort}
              onChange={(e) => onChange({ sshPort: e.target.value })}
              placeholder="22"
              className="w-full px-3 py-2 text-sm font-mono tabular-nums text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
            />
          </label>
          <label className="block space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-semibold text-slate-800">Username</span>
              <InfoTooltip
                title="集群登录账号 (Username)"
                meaning="拥有 Slurm 提交权限以及 SCRIPT_DIR、remoteBasePath 读写权限的 Linux 用户名。"
              />
            </div>
            <input
              type="text"
              value={settings.sshUser}
              onChange={(e) => onChange({ sshUser: e.target.value })}
              placeholder="zengxin"
              className="w-full px-3 py-2 text-sm font-mono text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
          <label className="block space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-semibold text-slate-800">SSH Password</span>
              <InfoTooltip
                title="SSH 登录密码"
                meaning="仅在当前会话保存在后端 Node.js 进程内存中用于建立短连接，绝不落盘或写入浏览器本地存储，断开连接或重启服务即自动清除。"
              />
            </div>
            <input
              type="password"
              value={settings.sshPass}
              onChange={(e) => onChange({ sshPass: e.target.value })}
              placeholder="Held in memory only (never stored in localStorage)"
              className="w-full px-3 py-2 text-sm font-mono text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
            />
          </label>

          <div className="flex items-center gap-3">
            <button
              type="submit"
              disabled={connecting}
              className="tech-glow-btn inline-flex items-center gap-2 px-4 py-2 text-[13px] font-semibold text-white rounded-lg disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {connecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plug className="w-4 h-4" />}
              {sshConnected ? 'Re-Verify Connection' : 'Connect & Verify'}
            </button>

            {sshConnected && (
              <button
                type="button"
                onClick={onDisconnect}
                className="inline-flex items-center gap-2 px-4 py-2 text-[13px] font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Unplug className="w-4 h-4" />
                Disconnect
              </button>
            )}
          </div>
        </div>
      </form>

      {/* Remote Toolchain & Directories */}
      <div className="tech-card rounded-2xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-[15px] font-bold text-slate-950">
              Remote Storage &amp; Bioinformatics Toolchain Paths
            </h2>
            <p className="text-[13px] text-slate-600 mt-0.5">
              Applied automatically to each target workspace upon batch submission (see Help for technical file mapping).
            </p>
          </div>
          <button
            type="button"
            onClick={handleResetPaths}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Default Paths
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <label className="block space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-semibold text-slate-800">Remote Workspace Base (remoteBasePath)</span>
              <InfoTooltip
                title="远程工作区根目录 (remoteBasePath)"
                meaning="HPC 共享存储上用于存放所有批次任务、输入序列及结果产物的父级目录。"
                method="每次提交都会在 <remoteBasePath>/jobs/<BatchID>/ 下创建独立工作空间，互不干扰。"
                recommended="请确保该路径位于计算节点和登录节点均可共同挂载读写的共享文件系统（如 /share/... 或 /lustre/...）。"
                example="/share/users/zengxin/workspace/humanization"
              />
            </div>
            <input
              type="text"
              value={settings.remoteBasePath}
              onChange={(e) => onChange({ remoteBasePath: e.target.value })}
              className="w-full px-3 py-2 text-[13px] font-mono text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
            />
          </label>

          <label className="block space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-semibold text-slate-800">Remote Pipeline Scripts Dir (SCRIPT_DIR)</span>
              <InfoTooltip
                title="远程核心流程目录 (SCRIPT_DIR)"
                meaning="指向服务器上您已预置好的抗体人源化分析脚本与 Slurm 提交模板目录（具体脚本清单见 Help 帮助中心）。"
                method="系统绝不修改您的原始流程脚本，仅在各靶点沙盒中动态注入参数配置后调用。"
                recommended="连接集群时会自动检测该目录是否存在，若提示缺失请核对服务器绝对路径。"
              />
            </div>
            <input
              type="text"
              value={settings.scriptDir}
              onChange={(e) => onChange({ scriptDir: e.target.value })}
              className="w-full px-3 py-2 text-[13px] font-mono text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
            />
          </label>

          <label className="block space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-semibold text-slate-800">Conda Profile Script (conda.sh)</span>
              <InfoTooltip
                title="Conda 初始化脚本 (conda.sh)"
                meaning="非交互式 Bash 作业在执行 conda activate 前必须 source 的环境初始化脚本绝对路径。"
                example="/share/apps/miniconda3/etc/profile.d/conda.sh"
              />
            </div>
            <input
              type="text"
              value={settings.condaProfile}
              onChange={(e) => onChange({ condaProfile: e.target.value })}
              className="w-full px-3 py-2 text-[13px] font-mono text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
            />
          </label>

          <label className="block space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-semibold text-slate-800">BioPhi OASIS Database (OASIS_DB)</span>
              <InfoTooltip
                title="BioPhi OASis 人类抗体库路径 (OASIS_DB)"
                meaning="指向本地部署的 Observed Antibody Space (OAS) 9-mer 肽段数据库（SQLite/目录），供脚本计算 OASis Identity 与 Percentile。"
              />
            </div>
            <input
              type="text"
              value={settings.oasisDb}
              onChange={(e) => onChange({ oasisDb: e.target.value })}
              className="w-full px-3 py-2 text-[13px] font-mono text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
            />
          </label>

          <label className="block space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-semibold text-slate-800">IMGT Germline Directory (IMGT_DB_DIR)</span>
              <InfoTooltip
                title="IMGT 种系参考库目录 (IMGT_DB_DIR)"
                meaning="存放人类 IGHV/IGKV/IGLV V/J 种系基因序列的目录，供 IgBLAST / ANARCI 计算 Total/Heavy/Light Germline Identity (%) 与种系归属。"
              />
            </div>
            <input
              type="text"
              value={settings.imgtDbDir}
              onChange={(e) => onChange({ imgtDbDir: e.target.value })}
              className="w-full px-3 py-2 text-[13px] font-mono text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold text-slate-800">Slurm CPU Partition</span>
                <InfoTooltip
                  title="Slurm CPU 计算分区 (CPU_PARTITION)"
                  meaning="指定 Stage 1 双基线 CPU MSA 作业提交到哪个 Slurm CPU 分区。"
                  recommended="填写您集群上可用的 CPU 队列名（常见如 cpu、compute、normal 等，可用 sinfo 查看）。"
                  formula="sbatch -p <cpuPartition>"
                />
              </div>
              <input
                type="text"
                value={settings.cpuPartition}
                onChange={(e) => onChange({ cpuPartition: e.target.value })}
                className="w-full px-3 py-2 text-[13px] font-mono text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              />
            </label>
            <label className="block space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[13px] font-semibold text-slate-800">Cooldown (sec)</span>
                <InfoTooltip
                  title="顺序批间冷却时间 (Cooldown)"
                  meaning="在严格顺序执行模式中，上一个靶点全部完成后等待多少秒再启动下一个靶点。"
                  method="留出缓冲窗口让 NFS 磁盘缓存与 Slurm 调度状态彻底刷新，防止大文件刚落盘即触发下一任务引发拥堵。"
                  recommended="建议值：15–30 秒（默认 15 秒）；若仅做快速小测试可设为 5 秒。"
                />
              </div>
              <input
                type="number"
                min={0}
                max={600}
                value={settings.cooldownSeconds}
                onChange={(e) => onChange({ cooldownSeconds: Math.max(0, Number(e.target.value) || 0) })}
                className="w-full px-3 py-2 text-[13px] font-mono tabular-nums text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              />
            </label>
          </div>
        </div>

        <div className="pt-4 border-t border-slate-200">
          <div className="flex items-center gap-2 mb-3">
            <p className="text-[13px] font-bold text-slate-900">Conda Environments</p>
            <InfoTooltip
              title="多模块独立 Conda 环境映射"
              meaning="由于抗体工程流水线依赖多个不同 Python/CUDA 版本的生信与深度学习工具，脚本会按阶段自动切换以下 4 个独立 Conda 环境。"
            />
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            <label className="block space-y-1.5">
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-semibold text-slate-700">Core (ENV_ANTIBODY)</span>
                <InfoTooltip
                  title="核心主流程环境 (ENV_ANTIBODY)"
                  meaning="运行组合生成、RMSD/DockQ 结构评估、理化属性汇总及 Word 交付报告生成的主 Python 环境（含 Biopython、python-docx、pandas 等）。"
                />
              </div>
              <input
                type="text"
                value={settings.envAntibody}
                onChange={(e) => onChange({ envAntibody: e.target.value })}
                className="w-full px-2.5 py-2 text-[13px] font-mono text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              />
            </label>
            <label className="block space-y-1.5">
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-semibold text-slate-700">ProGen2 (ENV_PROGEN)</span>
                <InfoTooltip
                  title="语言模型打分环境 (ENV_PROGEN)"
                  meaning="用于运行 ProGen2 蛋白质语言模型并计算 VH/VL 及整体序列困惑度 (Perplexity) 的 PyTorch/GPU 环境。"
                />
              </div>
              <input
                type="text"
                value={settings.envProgen}
                onChange={(e) => onChange({ envProgen: e.target.value })}
                className="w-full px-2.5 py-2 text-[13px] font-mono text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              />
            </label>
            <label className="block space-y-1.5">
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-semibold text-slate-700">NetMHCIIpan (ENV_ADA)</span>
                <InfoTooltip
                  title="免疫原性预测环境 (ENV_ADA)"
                  meaning="用于运行 NetMHCIIpan 4.x 评估 HLA-DRB1 结合表位负荷 (Global_DRB1_Score) 及拟合临床 Predicted_ADA_Rate(%) 的环境。"
                />
              </div>
              <input
                type="text"
                value={settings.envAda}
                onChange={(e) => onChange({ envAda: e.target.value })}
                className="w-full px-2.5 py-2 text-[13px] font-mono text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              />
            </label>
            <label className="block space-y-1.5">
              <div className="flex items-center justify-between gap-1">
                <span className="text-xs font-semibold text-slate-700">BioPhi (ENV_BIOPHI)</span>
                <InfoTooltip
                  title="BioPhi OASis 人源化打分环境 (ENV_BIOPHI)"
                  meaning="安装有 BioPhi / ANARCI 的独立环境，用于计算 OASis Identity、OASis Percentile 及种系比对注释。"
                />
              </div>
              <input
                type="text"
                value={settings.envBiophi}
                onChange={(e) => onChange({ envBiophi: e.target.value })}
                className="w-full px-2.5 py-2 text-[13px] font-mono text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              />
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}
