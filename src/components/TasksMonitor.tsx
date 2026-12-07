import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  CheckCircle2,
  Clock,
  Download,
  FileText,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  Terminal,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  AntibodyType,
  BatchJobStatus,
  TargetJobStatus,
  TargetPipelineParams,
  ToolchainSettings,
} from '../types';
import { DEFAULT_VHH_PARAMS, DEFAULT_VHVL_PARAMS } from '../utils/defaults';
import { downloadVerifiedFile, triggerStreamingArchiveDownload } from '../utils/download';
import type { HelpSectionId } from './HelpPage';
import InfoTooltip from './InfoTooltip';
import ParameterPanel from './ParameterPanel';

interface TasksMonitorProps {
  settings: ToolchainSettings;
  sshConnected: boolean;
  vhhPreset: TargetPipelineParams;
  vhvlPreset: TargetPipelineParams;
  highlightBatchId?: string | null;
  onOpenResults: (ctx: {
    batchId: string;
    targetPrefix: string;
    antibodyType: AntibodyType | 'Unknown';
  }) => void;
  onGoToSettings: () => void;
  onSshDisconnected?: () => void;
  onOpenHelp?: (section: HelpSectionId) => void;
}

interface ConfirmActionState {
  title: string;
  description: string;
  confirmLabel: string;
  danger: boolean;
  onConfirm: () => Promise<void>;
}

const STAGE_OPTIONS = [
  { value: 0, label: '0 · Smart Checkpoint Resume (keep all completed stages & caches)' },
  { value: 5, label: 'Stage 5 · Re-run Dreamteam Selection & Word Report only (keep S1–S4)' },
  { value: 4, label: 'Stage 4 · Re-run Immunogenicity & ProGen2 Naturalness (keep S1–S3 AF3)' },
  { value: 3, label: 'Stage 3 · Re-run Elite Sampling & AF3 Refinement (keep S1–S2)' },
  { value: 2, label: 'Stage 2 · Re-run MBE Expansion & Recombination (keep S1 Screening)' },
  { value: 1, label: 'Stage 1 · Clean Stage Outputs & Full Re-run from Scratch' },
];

export default function TasksMonitor({
  settings,
  sshConnected,
  vhhPreset,
  vhvlPreset,
  highlightBatchId,
  onOpenResults,
  onGoToSettings,
  onSshDisconnected,
  onOpenHelp,
}: TasksMonitorProps) {
  const [batches, setBatches] = useState<BatchJobStatus[]>([]);
  const [loading, setLoading] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Log viewer modal state
  const [logModal, setLogModal] = useState<{
    batchId: string;
    targetPrefix?: string;
    content: string;
    loading: boolean;
    lines: number;
  } | null>(null);

  // Stage-level rerun modal state
  const [rerunModal, setRerunModal] = useState<{
    batchId: string;
    target: TargetJobStatus;
    fromStage: number;
    params: TargetPipelineParams;
    submitting: boolean;
  } | null>(null);

  // Inline confirm dialog
  const [confirmState, setConfirmState] = useState<ConfirmActionState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const fetchJobs = useCallback(
    async (silent = false) => {
      if (!sshConnected || !settings.remoteBasePath) return;
      if (!silent) setLoading(true);
      try {
        const res = await fetch('/api/jobs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ remoteBasePath: settings.remoteBasePath }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to fetch HPC cluster jobs');
        setBatches(Array.isArray(data) ? data : []);
        setLastUpdated(new Date().toLocaleTimeString());
      } catch (err: any) {
        const msg = String(err?.message || '');
        if (/not connected|尚未建立\s*ssh/i.test(msg)) {
          onSshDisconnected?.();
        }
        if (!silent) toast.error(msg || 'Failed to synchronize cluster status.');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [sshConnected, settings.remoteBasePath, onSshDisconnected]
  );

  useEffect(() => {
    if (!sshConnected) return;
    fetchJobs(false);
    const timer = setInterval(() => fetchJobs(true), 15000);
    return () => clearInterval(timer);
  }, [sshConnected, fetchJobs]);

  useEffect(() => {
    if (!logModal && !rerunModal && !confirmState) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (confirmState && !confirmBusy) setConfirmState(null);
      else if (rerunModal && !rerunModal.submitting) setRerunModal(null);
      else if (logModal) setLogModal(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [logModal, rerunModal, confirmState, confirmBusy]);

  const fetchLogs = async (batchId: string, targetPrefix?: string, lines = 350) => {
    setLogModal({ batchId, targetPrefix, content: '', loading: true, lines });
    try {
      const params = new URLSearchParams({
        remoteBasePath: settings.remoteBasePath,
        lines: String(lines),
      });
      if (targetPrefix) params.set('target', targetPrefix);
      const res = await fetch(`/api/jobs/${encodeURIComponent(batchId)}/logs?${params.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to read remote log');
      setLogModal({ batchId, targetPrefix, content: data.log || '(Empty log)', loading: false, lines });
    } catch (err: any) {
      setLogModal({
        batchId,
        targetPrefix,
        content: `Failed to read log: ${err.message}`,
        loading: false,
        lines,
      });
    }
  };

  const handleResumeBatch = async (batchId: string) => {
    setBusyKey(`resume_${batchId}`);
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(batchId)}/resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ remoteBasePath: settings.remoteBasePath }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to resume batch');
      toast.success(`Triggered sequential checkpoint resume for ${batchId}.`);
      fetchJobs(true);
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setBusyKey(null);
    }
  };

  const openRerunModal = (batchId: string, target: TargetJobStatus) => {
    const isVhh = target.antibodyType === 'VHH';
    const base = isVhh
      ? { ...DEFAULT_VHH_PARAMS, ...vhhPreset }
      : { ...DEFAULT_VHVL_PARAMS, ...vhvlPreset };
    const merged: TargetPipelineParams = { ...base, ...(target.effectiveParams || {}) };
    setRerunModal({
      batchId,
      target,
      fromStage: target.status === 'Completed' ? 5 : 0,
      params: merged,
      submitting: false,
    });
  };

  const handleConfirmRerun = async () => {
    if (!rerunModal) return;
    setRerunModal((prev) => (prev ? { ...prev, submitting: true } : null));
    try {
      const res = await fetch(`/api/jobs/${encodeURIComponent(rerunModal.batchId)}/resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          remoteBasePath: settings.remoteBasePath,
          targetPrefix: rerunModal.target.prefix,
          fromStage: rerunModal.fromStage > 0 ? rerunModal.fromStage : undefined,
          updatedParams: rerunModal.params,
          toolchain: settings,
          antibodyType: rerunModal.target.antibodyType === 'VHH' ? 'VHH' : 'VHVL',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to start stage rerun');
      toast.success(
        `Started ${rerunModal.target.prefix} ${
          rerunModal.fromStage > 0 ? `from Stage ${rerunModal.fromStage}` : 'checkpoint resume'
        }.`
      );
      setRerunModal(null);
      fetchJobs(true);
    } catch (err: any) {
      toast.error(err.message);
      setRerunModal((prev) => (prev ? { ...prev, submitting: false } : null));
    }
  };

  const triggerDownload = (
    url: string,
    type: string,
    fallbackName: string,
    label: string
  ) => {
    if (type === 'all') {
      triggerStreamingArchiveDownload(url, label);
      return;
    }
    void downloadVerifiedFile(url, fallbackName, label);
  };

  const buildDownloadUrl = (batchId: string, type: string, targetPrefix?: string) => {
    const q = new URLSearchParams({
      remoteBasePath: settings.remoteBasePath,
      type,
    });
    if (targetPrefix) {
      return `/api/jobs/${encodeURIComponent(batchId)}/download/${encodeURIComponent(targetPrefix)}?${q.toString()}`;
    }
    return `/api/jobs/${encodeURIComponent(batchId)}/download?${q.toString()}`;
  };

  const renderStatus = (status: TargetJobStatus['status']) => {
    switch (status) {
      case 'Completed':
        return (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700 whitespace-nowrap">
            <CheckCircle2 className="w-3.5 h-3.5" />
            Completed
          </span>
        );
      case 'Running':
        return (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 whitespace-nowrap">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Running
          </span>
        );
      case 'Queued':
        return (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 whitespace-nowrap">
            <Clock className="w-3.5 h-3.5" />
            Queued
          </span>
        );
      case 'Failed/Stopped':
        return (
          <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-700 whitespace-nowrap">
            <XCircle className="w-3.5 h-3.5" />
            Stopped / Failed
          </span>
        );
      default:
        return <span className="text-[13px] font-medium text-slate-600">○ Pending</span>;
    }
  };

  if (!sshConnected) {
    return (
      <div className="max-w-3xl mx-auto tech-card tech-accent-bar rounded-2xl p-12 text-center space-y-4">
        <p className="text-base font-bold text-slate-950">HPC Cluster Not Connected</p>
        <p className="text-sm text-slate-700 max-w-md mx-auto leading-relaxed">
          Establish an SSH connection in Settings first. Once connected, AbHumanize Studio automatically polls
          remote 5-stage checkpoints and live Slurm queues every 15 seconds.
        </p>
        <button
          type="button"
          onClick={onGoToSettings}
          className="tech-glow-btn inline-flex items-center gap-2 px-4 py-2 text-[13px] font-semibold text-white rounded-lg cursor-pointer"
        >
          Configure SSH Connection
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="tech-card tech-accent-bar rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="studio-kicker">
            Live Slurm Telemetry · 15s Sync
          </p>
          <h1 className="studio-page-title text-2xl mt-1">
            HPC Cluster Monitor &amp; Deliverables
          </h1>
          <p className="text-[13px] text-slate-600 font-mono tabular-nums mt-1">
            Workspace {settings.remoteBasePath}/jobs
            {lastUpdated ? ` · Last synced ${lastUpdated} (15s auto-poll)` : ''}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {onOpenHelp && (
            <button
              type="button"
              onClick={() => onOpenHelp('parameters')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-[13px] font-semibold text-slate-700 bg-white border border-slate-300 hover:border-blue-400 hover:text-blue-700 rounded-lg shadow-2xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="Open Stage Rerun & Slurm Monitor Guide"
            >
              <BookOpen className="w-3.5 h-3.5 text-blue-600" />
              Guide
            </button>
          )}
          <button
            type="button"
            onClick={() => fetchJobs(false)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-[13px] font-semibold text-slate-800 bg-white border border-slate-300 hover:border-blue-400 hover:text-blue-700 rounded-lg shadow-2xs transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 text-blue-600 ${loading ? 'animate-spin' : ''}`} />
            Refresh Status
          </button>
        </div>
      </div>

      {loading && batches.length === 0 ? (
        <div className="tech-card rounded-2xl p-12 flex items-center justify-center gap-2.5 text-sm text-slate-700 font-medium">
          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
          Probing remote job directories and Slurm queue...
        </div>
      ) : batches.length === 0 ? (
        <div className="tech-card rounded-2xl p-14 text-center space-y-2">
          <p className="text-base font-bold text-slate-900">No batch jobs found in remote workspace</p>
          <p className="text-sm text-slate-600">
            Upload antibody alignments on the Pipeline tab and submit a sequential batch to monitor 5-stage progress and Slurm jobs here.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {batches.map((batch) => {
            const isHighlighted = highlightBatchId === batch.batchId;
            return (
              <div
                key={batch.batchId}
                className={`tech-card rounded-2xl overflow-hidden ${
                  isHighlighted ? 'ring-2 ring-blue-400/50 border-blue-400' : ''
                }`}
              >
                {/* Batch Summary Bar */}
                <div className="px-5 py-4 bg-gradient-to-r from-slate-50/90 via-white to-sky-50/40 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="text-[15px] font-bold font-mono text-slate-950">{batch.batchId}</h2>
                      <span
                        className={`text-[13px] font-mono font-semibold ${
                          batch.batchRunning ? 'text-blue-700' : 'text-slate-600'
                        }`}
                      >
                        {batch.batchRunning ? '● Sequential Runner Active' : '○ Runner Idle'}
                      </span>
                      <span className="text-[13px] font-mono text-slate-700 tabular-nums">
                        · Completed {batch.completedTargets}/{batch.totalTargets}
                        {batch.failedTargets > 0 ? ` · Stopped ${batch.failedTargets}` : ''}
                      </span>
                    </div>
                    {batch.createdAt && (
                      <p className="text-xs font-mono text-slate-600 tabular-nums">
                        Created {new Date(batch.createdAt).toLocaleString()}
                      </p>
                    )}
                  </div>

                  {/* Batch-level actions */}
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => fetchLogs(batch.batchId)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Terminal className="w-3.5 h-3.5" />
                      Batch Log
                    </button>

                    {!batch.batchRunning && batch.completedTargets < batch.totalTargets && (
                      <button
                        type="button"
                        disabled={busyKey === `resume_${batch.batchId}`}
                        onClick={() => handleResumeBatch(batch.batchId)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Resume Unfinished
                      </button>
                    )}

                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          triggerDownload(
                            buildDownloadUrl(batch.batchId, 'deliverables'),
                            'deliverables',
                            `${batch.batchId}_deliverables.tar.gz`,
                            `${batch.batchId} 交付物精简包`
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Deliverables
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          triggerDownload(
                            buildDownloadUrl(batch.batchId, 'all'),
                            'all',
                            `${batch.batchId}_all.tar.gz`,
                            `${batch.batchId} 全量归档`
                          )
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Full Archive
                      </button>
                      <InfoTooltip
                        title="交付物精简包（校验下载）vs 全量归档"
                        meaning="Deliverables（交付物精简包）包含 Word 报告 (.docx)、Dreamteam & Dashboard CSV、合成 FASTA 与 Stage 1 分析报告；远程打包后自动执行 gzip -t 校验并经由 SFTP / 256 KB 分块 Base64 + Content-Length 完整核验下载，杜绝堡垒机截断。"
                        method="Full Archive（全量归档）通过流式 tar.gz 打包整个批次目录（含全部 AF3 CIF/PDB 与 MSA 中间文件，体积可能达数 GB）。"
                        recommended="日常汇报交付请选 Deliverables；仅需备份 AF3 原始全量结构文件时再选 Full Archive。"
                      />
                    </div>

                    {batch.batchRunning && (
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmState({
                            title: `Stop entire batch ${batch.batchId}?`,
                            description:
                              'Terminates the remote batch runner process and cancels active AF3MSA / AF3Fold Slurm jobs for this batch. Completed intermediate checkpoints remain intact for future resume.',
                            confirmLabel: 'Stop Batch',
                            danger: true,
                            onConfirm: async () => {
                              const res = await fetch(`/api/jobs/${encodeURIComponent(batch.batchId)}/cancel`, {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ remoteBasePath: settings.remoteBasePath }),
                              });
                              if (!res.ok) throw new Error('Failed to stop batch');
                              toast.success(`Sent stop & scancel commands for batch ${batch.batchId}.`);
                              fetchJobs(true);
                            },
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-amber-700 bg-white border border-amber-300 hover:bg-amber-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Square className="w-3 h-3" />
                        Stop Batch
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() =>
                        setConfirmState({
                          title: `Permanently delete batch ${batch.batchId}?`,
                          description:
                            'Stops all associated processes and runs rm -rf on the remote batch directory. All outputs and checkpoints will be irreversibly removed.',
                          confirmLabel: 'Delete Permanently',
                          danger: true,
                          onConfirm: async () => {
                            const res = await fetch(`/api/jobs/${encodeURIComponent(batch.batchId)}/delete`, {
                              method: 'DELETE',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ remoteBasePath: settings.remoteBasePath }),
                            });
                            if (!res.ok) throw new Error('Failed to delete batch');
                            toast.success(`Deleted remote batch ${batch.batchId}.`);
                            fetchJobs(true);
                          },
                        })
                      }
                      className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-rose-700 bg-white border border-slate-200 hover:bg-rose-50 hover:border-rose-200 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                      title="Delete batch permanently"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Targets Table */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-xs font-bold text-slate-700 bg-slate-50/70">
                        <th className="py-3 pl-5 pr-2 w-10">#</th>
                        <th className="py-3 px-3">Target / Type</th>
                        <th className="py-3 px-3">Status</th>
                        <th className="py-3 px-3">
                          <span className="inline-flex items-center gap-1">
                            5-Stage Checkpoints
                            <InfoTooltip
                              title="5 阶段断点锚点监控 (S1–S5)"
                              meaning="实时探测每个靶点在远程 5 个流水线阶段的里程碑产物：S1 探索、S2 MBE 重组、S3 AF3 精修、S4 免疫原性/成药性、S5 Dreamteam 终选与 Word 交付。"
                              method="后台每隔 15 秒通过 SSH 检查远程锚点文件。若任务中断，已完成阶段（绿色 ✓）会完整保留，点击 Resume 可直接从断点续跑。"
                              recommended="如需微调终选数量等参数，可直接点击 Resume / Tune 选择仅从 Stage 5 重跑，数分钟即可出新报告。"
                            />
                          </span>
                        </th>
                        <th className="py-3 px-3">
                          <span className="inline-flex items-center gap-1">
                            Slurm Queue (R/PD)
                            <InfoTooltip
                              title="Slurm GPU / CPU 实时队列计数 (R/PD)"
                              meaning="实时展示当前靶点在集群 Slurm 队列中的 AlphaFold3 MSA（CPU）与 Fold（GPU）作业数量，格式为“运行中 R / 排队中 PD”。"
                              method="由后端实时解析 squeue 输出并按每个靶点唯一的 Slurm Target ID 精准匹配统计。"
                              example="MSA 4/12 表示 4 个正在运行、12 个正在排队等待资源。"
                            />
                          </span>
                        </th>
                        <th className="py-3 pl-3 pr-5 text-right">Deliverables &amp; Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-[13px]">
                      {batch.targets.map((target, idx) => {
                        const msaTotal = target.slurmMsaRunning + target.slurmMsaPending;
                        const foldTotal = target.slurmFoldRunning + target.slurmFoldPending;

                        return (
                          <tr key={target.prefix} className="hover:bg-slate-50/70">
                            <td className="py-3.5 pl-5 pr-2 font-mono font-semibold text-slate-600 tabular-nums">{idx + 1}</td>
                            <td className="py-3.5 px-3">
                              <div className="font-mono font-bold text-slate-950">{target.prefix}</div>
                              <div className="text-xs font-mono text-slate-600 mt-0.5">
                                {target.antibodyType}
                                {target.effectiveParams?.s3MsaStrategy
                                  ? ` · S3=${target.effectiveParams.s3MsaStrategy}`
                                  : ''}
                                {target.effectiveParams?.s5TopK ? ` · top_k=${target.effectiveParams.s5TopK}` : ''}
                              </div>
                            </td>
                            <td className="py-3.5 px-3">{renderStatus(target.status)}</td>
                            <td className="py-3.5 px-3">
                              <div className="flex items-center gap-1.5">
                                {target.stages.map((st) => {
                                  const cls =
                                    st.status === 'completed'
                                      ? 'bg-emerald-50 border-emerald-300 text-emerald-900 font-semibold'
                                      : st.status === 'running'
                                        ? 'bg-blue-50 border-blue-400 text-blue-900 font-bold'
                                        : st.status === 'failed'
                                          ? 'bg-rose-50 border-rose-300 text-rose-900 font-semibold'
                                          : 'bg-slate-50 border-slate-200 text-slate-600';
                                  const glyph =
                                    st.status === 'completed'
                                      ? '✓'
                                      : st.status === 'running'
                                        ? '●'
                                        : st.status === 'failed'
                                          ? '✕'
                                          : '○';
                                  return (
                                    <span
                                      key={st.stage}
                                      title={`${st.label}${st.detail ? ` (${st.detail})` : ''}`}
                                      className={`px-2 py-0.5 text-xs font-mono rounded border whitespace-nowrap ${cls}`}
                                    >
                                      {glyph} S{st.stage}
                                    </span>
                                  );
                                })}
                              </div>
                            </td>
                            <td className="py-3.5 px-3 font-mono text-xs tabular-nums whitespace-nowrap">
                              {msaTotal + foldTotal > 0 ? (
                                <div className="space-y-0.5">
                                  <div className="text-slate-800">
                                    MSA <strong className="text-blue-700">{target.slurmMsaRunning}</strong>/{target.slurmMsaPending}
                                  </div>
                                  <div className="text-slate-800">
                                    Fold <strong className="text-blue-700">{target.slurmFoldRunning}</strong>/{target.slurmFoldPending}
                                  </div>
                                </div>
                              ) : (
                                <span className="text-slate-500">—</span>
                              )}
                            </td>
                            <td className="py-3.5 pl-3 pr-5">
                              <div className="flex items-center justify-end gap-1.5 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => fetchLogs(batch.batchId, target.prefix)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded cursor-pointer"
                                  title="Inspect live audit log"
                                >
                                  <Terminal className="w-3 h-3" />
                                  Log
                                </button>

                                <button
                                  type="button"
                                  onClick={() => openRerunModal(batch.batchId, target)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded cursor-pointer whitespace-nowrap"
                                  title="Checkpoint resume or tune parameters and rerun from a selected stage"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  Resume / Tune
                                </button>

                                {(target.hasDashboardCsv || target.hasDreamteamCsv) && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onOpenResults({
                                        batchId: batch.batchId,
                                        targetPrefix: target.prefix,
                                        antibodyType: target.antibodyType,
                                      })
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded cursor-pointer whitespace-nowrap"
                                    title="Open Analytics Dashboard, curate finalist table, and regenerate Word report"
                                  >
                                    <BarChart3 className="w-3 h-3" />
                                    Analytics / Trim
                                  </button>
                                )}

                                {target.hasDreamteamCsv && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      triggerDownload(
                                        buildDownloadUrl(batch.batchId, 'dreamteam_csv', target.prefix),
                                        'dreamteam_csv',
                                        `${target.prefix}_top_dreamteam_report.csv`,
                                        `${target.prefix} 终选 CSV`
                                      )
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded cursor-pointer whitespace-nowrap"
                                    title="Download curated finalist table (CSV)"
                                  >
                                    CSV
                                  </button>
                                )}

                                {target.hasWordReport && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      triggerDownload(
                                        buildDownloadUrl(batch.batchId, 'docx', target.prefix),
                                        'docx',
                                        `${target.prefix}_Humanization_Report.docx`,
                                        `${target.prefix} Word 报告`
                                      )
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded cursor-pointer whitespace-nowrap"
                                    title="Download verified Word (.docx) report"
                                  >
                                    <FileText className="w-3 h-3" />
                                    Word
                                  </button>
                                )}

                                {target.hasFasta && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      triggerDownload(
                                        buildDownloadUrl(batch.batchId, 'fasta', target.prefix),
                                        'fasta',
                                        `${target.prefix}_top_dreamteam_for_synthesis.fasta`,
                                        `${target.prefix} 合成 FASTA`
                                      )
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded cursor-pointer whitespace-nowrap"
                                    title="Download gene synthesis FASTA"
                                  >
                                    FASTA
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() =>
                                    triggerDownload(
                                      buildDownloadUrl(batch.batchId, 'results', target.prefix),
                                      'results',
                                      `${target.prefix}_deliverables.tar.gz`,
                                      `${target.prefix} 交付物压缩包`
                                    )
                                  }
                                  className="inline-flex items-center gap-1 px-2 py-1 text-xs font-semibold text-slate-600 bg-white border border-slate-200 hover:bg-slate-50 rounded cursor-pointer whitespace-nowrap"
                                  title="Download verified target deliverables bundle (.tar.gz)"
                                >
                                  <Download className="w-3 h-3" />
                                </button>

                                {target.status === 'Running' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmState({
                                        title: `Stop target ${target.prefix}?`,
                                        description:
                                          'Stops the remote pipeline process for this target and cancels its associated Slurm jobs.',
                                        confirmLabel: 'Stop Target',
                                        danger: true,
                                        onConfirm: async () => {
                                          const res = await fetch(
                                            `/api/jobs/${encodeURIComponent(batch.batchId)}/cancel/${encodeURIComponent(target.prefix)}`,
                                            {
                                              method: 'POST',
                                              headers: { 'Content-Type': 'application/json' },
                                              body: JSON.stringify({ remoteBasePath: settings.remoteBasePath }),
                                            }
                                          );
                                          if (!res.ok) throw new Error('Failed to stop target');
                                          toast.success(`Stopped target ${target.prefix}.`);
                                          fetchJobs(true);
                                        },
                                      })
                                    }
                                    className="inline-flex items-center p-1 text-amber-700 hover:bg-amber-50 rounded cursor-pointer"
                                    title="Stop this target"
                                  >
                                    <Square className="w-3 h-3" />
                                  </button>
                                )}

                                <button
                                  type="button"
                                  onClick={() =>
                                    setConfirmState({
                                      title: `Delete target ${target.prefix}?`,
                                      description:
                                        'Permanently deletes this target directory and input files from the remote batch. Cannot be undone.',
                                      confirmLabel: 'Delete Target',
                                      danger: true,
                                      onConfirm: async () => {
                                        const res = await fetch(
                                          `/api/jobs/${encodeURIComponent(batch.batchId)}/delete/${encodeURIComponent(target.prefix)}`,
                                          {
                                            method: 'DELETE',
                                            headers: { 'Content-Type': 'application/json' },
                                            body: JSON.stringify({ remoteBasePath: settings.remoteBasePath }),
                                          }
                                        );
                                        if (!res.ok) throw new Error('Failed to delete target');
                                        toast.success(`Deleted target ${target.prefix}.`);
                                        fetchJobs(true);
                                      },
                                    })
                                  }
                                  className="inline-flex items-center p-1 text-slate-400 hover:text-rose-700 rounded cursor-pointer"
                                  title="Delete this target"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Live Audit Log Modal */}
      {logModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => setLogModal(null)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl w-full max-w-5xl max-h-[85vh] flex flex-col overflow-hidden shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold font-mono text-slate-900">
                  {logModal.targetPrefix
                    ? `${logModal.batchId} / ${logModal.targetPrefix} · Audit Log`
                    : `${logModal.batchId} · Master Batch Log`}
                </h3>
                <p className="text-[11px] text-slate-500">Showing tail {logModal.lines} lines of remote output</p>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={logModal.lines}
                  onChange={(e) =>
                    fetchLogs(logModal.batchId, logModal.targetPrefix, Number(e.target.value))
                  }
                  className="px-2 py-1 text-xs font-mono border border-slate-300 rounded-md bg-white"
                >
                  <option value={350}>350 lines</option>
                  <option value={1000}>1000 lines</option>
                  <option value={2000}>2000 lines</option>
                </select>
                <button
                  type="button"
                  onClick={() => fetchLogs(logModal.batchId, logModal.targetPrefix, logModal.lines)}
                  disabled={logModal.loading}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${logModal.loading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
                <button
                  type="button"
                  onClick={() => setLogModal(null)}
                  className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <pre className="flex-1 p-4 bg-slate-50 text-slate-800 text-[12px] font-mono overflow-auto whitespace-pre-wrap leading-relaxed border-t border-slate-100">
              {logModal.loading ? 'Reading remote log over SSH...' : logModal.content}
            </pre>
          </div>
        </div>
      )}

      {/* Stage-Level Partial Rerun & Parameter Tweak Modal */}
      {rerunModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => {
            if (!rerunModal.submitting) setRerunModal(null);
          }}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl w-full max-w-4xl max-h-[88vh] flex flex-col overflow-hidden shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-[15px] font-bold text-slate-950 font-mono">
                  Resume / Stage Rerun · {rerunModal.target.prefix}
                </h3>
                <p className="text-[13px] text-slate-600 mt-0.5">
                  Updates target run parameters and clears only the selected stage &amp; downstream checkpoints while preserving upstream AF3 compute caches.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRerunModal(null)}
                className="p-1 text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5">
                  <span className="text-[13px] font-bold text-slate-950">Select Rerun Entry Stage</span>
                  <InfoTooltip
                    title="按阶段精准重跑 (保护上游算力)"
                    meaning="允许在修改部分下游参数后，仅清理目标阶段及其下游的检查点，完整保留耗时的上游 AlphaFold3 结构与 MSA 缓存。"
                    method="例如调整 Stage 5 的终选配额或中心 K 值后选择“Stage 5 重跑”，系统会更新目标运行配置并直接重新生成终选名单与 Word 交付报告。"
                    recommended="• 任务意外中断：选 0（智能断点续跑）。\n• 仅调整终选数量或 Word 报告：选 Stage 5（数分钟完成）。"
                  />
                </div>
                <select
                  value={rerunModal.fromStage}
                  onChange={(e) =>
                    setRerunModal((prev) => (prev ? { ...prev, fromStage: Number(e.target.value) } : null))
                  }
                  className="w-full px-3 py-2 text-[13px] font-mono text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
                >
                  {STAGE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="pt-2">
                <ParameterPanel
                  title="Update Target Run Parameters"
                  subtitle="Example: modify Stage 5 top_k and rerun from Stage 5 to regenerate the Word deliverable in minutes."
                  params={rerunModal.params}
                  isVhh={rerunModal.target.antibodyType === 'VHH'}
                  compact
                  onChange={(patch) =>
                    setRerunModal((prev) =>
                      prev ? { ...prev, params: { ...prev.params, ...patch } } : null
                    )
                  }
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={() => setRerunModal(null)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={rerunModal.submitting}
                onClick={handleConfirmRerun}
                className="tech-glow-btn inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white rounded-lg disabled:opacity-50 cursor-pointer"
              >
                {rerunModal.submitting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
                Save &amp; Launch Now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Dialog (Replaces window.confirm) */}
      {confirmState && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => {
            if (!confirmBusy) setConfirmState(null);
          }}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-[15px] font-bold text-slate-950">{confirmState.title}</h3>
            <p className="text-[13px] text-slate-700 leading-relaxed">{confirmState.description}</p>
            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setConfirmState(null)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={async () => {
                  setConfirmBusy(true);
                  try {
                    await confirmState.onConfirm();
                    setConfirmState(null);
                  } catch (err: any) {
                    toast.error(err.message || 'Action failed');
                  } finally {
                    setConfirmBusy(false);
                  }
                }}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white rounded-lg disabled:opacity-50 cursor-pointer ${
                  confirmState.danger ? 'bg-rose-600 hover:bg-rose-700' : 'bg-blue-600 hover:bg-blue-700'
                }`}
              >
                {confirmBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {confirmState.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
