import React, { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BookOpen,
  CheckCircle2,
  Dna,
  FileCode2,
  FolderOpen,
  Layers,
  Loader2,
  Play,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  AntibodyType,
  MandatorySiteEntry,
  PreflightIssue,
  TargetDraft,
  TargetPipelineParams,
  ToolchainSettings,
} from '../types';
import {
  DEFAULT_VHH_PARAMS,
  DEFAULT_VHVL_PARAMS,
  resolveTargetParams,
} from '../utils/defaults';
import {
  classifyUploadedTxt,
  estimateStage1Count,
  parseAlignmentFile,
  parseMutationSitesFile,
  serializeMutationSites,
  validateTarget,
} from '../utils/parser';
import { APP_VERSION } from '../utils/version';
import AlignmentInspector from './AlignmentInspector';
import type { HelpSectionId } from './HelpPage';
import InfoTooltip from './InfoTooltip';
import ParameterPanel from './ParameterPanel';
import heroBannerImg from '../assets/images/antibody_glacier_ribbon_1795657453270.jpg';

const HERO_IMG = heroBannerImg;

interface PipelineSubmitProps {
  settings: ToolchainSettings;
  sshConnected: boolean;
  vhhPreset: TargetPipelineParams;
  vhvlPreset: TargetPipelineParams;
  onUpdateVhhPreset: (next: TargetPipelineParams) => void;
  onUpdateVhvlPreset: (next: TargetPipelineParams) => void;
  onSubmitted: (batchId: string) => void;
  onGoToSettings: () => void;
  onOpenHelp?: (section: HelpSectionId) => void;
}

function defaultBatchId(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `ab_humanize_${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;
}

function stripMutationSuffix(fileName: string): string {
  const base = fileName.split(/[/\\]/).pop() || fileName;
  return base.replace(/_mutation_sites\.txt$/i, '').replace(/\.txt$/i, '');
}

export default function PipelineSubmit({
  settings,
  sshConnected,
  vhhPreset,
  vhvlPreset,
  onUpdateVhhPreset,
  onUpdateVhvlPreset,
  onSubmitted,
  onGoToSettings,
  onOpenHelp,
}: PipelineSubmitProps) {
  const [batchId, setBatchId] = useState<string>(defaultBatchId);
  const [targets, setTargets] = useState<TargetDraft[]>([]);
  const [pendingMutations, setPendingMutations] = useState<
    Record<string, { fileName: string; sites: MandatorySiteEntry[] }>
  >({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<'alignment' | 'params' | 'preflight'>('alignment');
  const [showGlobalPresets, setShowGlobalPresets] = useState(false);
  const [presetTab, setPresetTab] = useState<AntibodyType>('VHH');
  const [showEnvPreview, setShowEnvPreview] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [loadingSamples, setLoadingSamples] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const targetsRef = useRef<TargetDraft[]>(targets);
  targetsRef.current = targets;

  useEffect(() => {
    if (!showEnvPreview) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowEnvPreview(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showEnvPreview]);

  const ingestTextEntries = (entries: Array<{ fileName: string; content: string }>) => {
    const newTargetItems: Array<{ fileName: string; content: string }> = [];
    const newMutationMap: Record<string, { fileName: string; sites: MandatorySiteEntry[] }> = {
      ...pendingMutations,
    };
    let skipped = 0;

    for (const entry of entries) {
      const baseName = entry.fileName.split(/[/\\]/).pop() || entry.fileName;
      if (!baseName.toLowerCase().endsWith('.txt')) continue;
      if (baseName.startsWith('.') || baseName.startsWith('__MACOSX')) continue;

      const kind = classifyUploadedTxt(entry.fileName, entry.content);
      if (kind === 'mutation') {
        const key = stripMutationSuffix(baseName);
        newMutationMap[key] = {
          fileName: baseName,
          sites: parseMutationSitesFile(entry.content),
        };
      } else if (kind === 'target') {
        newTargetItems.push({ fileName: baseName, content: entry.content });
      } else {
        skipped += 1;
      }
    }

    setPendingMutations(newMutationMap);

    const nextList = targetsRef.current.map((t) => {
      const matched = newMutationMap[t.prefix];
      if (matched) {
        return {
          ...t,
          mandatoryFileName: matched.fileName,
          mandatorySites: matched.sites,
        };
      }
      return t;
    });

    const existingPrefixes = new Set(nextList.map((t) => t.prefix));
    let firstAddedId: string | null = null;

    for (const item of newTargetItems) {
      const parsed = parseAlignmentFile(item.fileName, item.content);
      const matchedMut = newMutationMap[parsed.prefix];
      const draft: TargetDraft = {
        id: `${parsed.prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        fileName: item.fileName,
        prefix: parsed.prefix,
        rawContent: item.content,
        antibodyType: parsed.antibodyType,
        baseName: parsed.baseName,
        slurmTargetId: parsed.slurmTargetId,
        vh: parsed.vh,
        vl: parsed.vl,
        mandatoryFileName: matchedMut ? matchedMut.fileName : null,
        mandatorySites: matchedMut ? matchedMut.sites : [],
        selectedSitesContent: null,
        paramOverrides: {},
        enabled: true,
      };

      if (existingPrefixes.has(parsed.prefix)) {
        const idx = nextList.findIndex((x) => x.prefix === parsed.prefix);
        if (idx >= 0) {
          nextList[idx] = { ...draft, id: nextList[idx].id };
        }
      } else {
        existingPrefixes.add(parsed.prefix);
        nextList.push(draft);
        if (!firstAddedId) firstAddedId = draft.id;
      }
    }

    setTargets(nextList);
    if (!selectedId && (firstAddedId || nextList.length > 0)) {
      setSelectedId(firstAddedId || nextList[0].id);
    }

    const mutCount = Object.keys(newMutationMap).length;
    if (newTargetItems.length > 0) {
      toast.success(
        `Parsed ${newTargetItems.length} target(s)${
          mutCount > 0 ? ` · auto-paired ${mutCount} mutation site file(s)` : ''
        }${skipped > 0 ? ` (${skipped} unrecognized skipped)` : ''}`
      );
    } else if (mutCount > 0) {
      toast.success('Loaded and synchronized mandatory mutation site file(s).');
    } else {
      toast.error('No valid 5-line alignment file or *_mutation_sites.txt detected.');
    }
  };

  const handleFilesSelected = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    const extracted: Array<{ fileName: string; content: string }> = [];
    for (const file of files) {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.zip')) {
        try {
          const zip = await JSZip.loadAsync(file);
          for (const [relativePath, zipEntry] of Object.entries(zip.files)) {
            if (zipEntry.dir || relativePath.includes('__MACOSX')) continue;
            if (relativePath.toLowerCase().endsWith('.txt')) {
              const content = await zipEntry.async('string');
              extracted.push({ fileName: relativePath, content });
            }
          }
        } catch (err: any) {
          toast.error(`Failed to extract ${file.name}: ${err.message}`);
        }
      } else if (lower.endsWith('.txt')) {
        const content = await file.text();
        const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
        extracted.push({ fileName: rel, content });
      }
    }

    if (extracted.length > 0) {
      ingestTextEntries(extracted);
    } else {
      toast.error('Please upload .txt alignment files, *_mutation_sites.txt, or a .zip archive.');
    }
  };

  const handleLoadSamples = async () => {
    setLoadingSamples(true);
    try {
      const res = await fetch('/api/samples');
      if (!res.ok) throw new Error('Failed to load sample directory.');
      const data = (await res.json()) as {
        targets: Array<{ fileName: string; content: string }>;
        mutations: Array<{ fileName: string; content: string }>;
      };
      const allEntries = [
        ...data.mutations.map((m) => ({ fileName: `Mutation/${m.fileName}`, content: m.content })),
        ...data.targets.map((t) => ({ fileName: `Targets/${t.fileName}`, content: t.content })),
      ];
      if (allEntries.length === 0) {
        toast.error('No sample files found in workspace /input directory.');
      } else {
        ingestTextEntries(allEntries);
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to load sample inputs.');
    } finally {
      setLoadingSamples(false);
    }
  };

  // Compute resolved params and 6-point preflight checks for all targets
  const targetMetaMap = useMemo(() => {
    const map = new Map<
      string,
      {
        effectiveParams: TargetPipelineParams;
        basePreset: TargetPipelineParams;
        issues: PreflightIssue[];
        errorCount: number;
        warningCount: number;
        estS1: number;
        overrideCount: number;
      }
    >();

    for (const t of targets) {
      const basePreset = t.antibodyType === 'VHH' ? vhhPreset : vhvlPreset;
      const effectiveParams = resolveTargetParams(t.antibodyType, vhhPreset, vhvlPreset, t.paramOverrides);
      const issues = validateTarget(t, effectiveParams, targets);
      const errorCount = issues.filter((i) => i.severity === 'error').length;
      const warningCount = issues.filter((i) => i.severity === 'warning').length;
      const estS1 = estimateStage1Count(t, effectiveParams);
      const overrideCount = (Object.keys(effectiveParams) as Array<keyof TargetPipelineParams>).filter(
        (k) => effectiveParams[k] !== basePreset[k]
      ).length;

      map.set(t.id, {
        effectiveParams,
        basePreset,
        issues,
        errorCount,
        warningCount,
        estS1,
        overrideCount,
      });
    }
    return map;
  }, [targets, vhhPreset, vhvlPreset]);

  const selectedTarget = useMemo(
    () => targets.find((t) => t.id === selectedId) || targets[0] || null,
    [targets, selectedId]
  );

  const selectedMeta = selectedTarget ? targetMetaMap.get(selectedTarget.id) || null : null;

  const enabledTargets = useMemo(() => targets.filter((t) => t.enabled), [targets]);
  const totalErrors = useMemo(
    () => enabledTargets.reduce((sum, t) => sum + (targetMetaMap.get(t.id)?.errorCount ?? 0), 0),
    [enabledTargets, targetMetaMap]
  );
  const totalWarnings = useMemo(
    () => enabledTargets.reduce((sum, t) => sum + (targetMetaMap.get(t.id)?.warningCount ?? 0), 0),
    [enabledTargets, targetMetaMap]
  );
  const totalEstS1 = useMemo(
    () => enabledTargets.reduce((sum, t) => sum + (targetMetaMap.get(t.id)?.estS1 ?? 0), 0),
    [enabledTargets, targetMetaMap]
  );

  const updateTarget = (id: string, updater: (t: TargetDraft) => TargetDraft) => {
    setTargets((prev) => prev.map((t) => (t.id === id ? updater(t) : t)));
  };

  const moveTarget = (index: number, delta: -1 | 1) => {
    setTargets((prev) => {
      const nextIdx = index + delta;
      if (nextIdx < 0 || nextIdx >= prev.length) return prev;
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  };

  const removeTarget = (id: string) => {
    const filtered = targetsRef.current.filter((t) => t.id !== id);
    setTargets(filtered);
    if (selectedId === id) {
      setSelectedId(filtered[0]?.id ?? null);
    }
  };

  const handleToggleMandatorySite = (chain: 'VH' | 'VL' | 'VHH', label: string) => {
    if (!selectedTarget) return;
    const normKey = `${chain === 'VHH' ? 'VH' : chain}:${label.toUpperCase()}`;
    updateTarget(selectedTarget.id, (t) => {
      const exists = t.mandatorySites.some(
        (s) => `${s.chain === 'VHH' ? 'VH' : s.chain}:${s.label.toUpperCase()}` === normKey
      );
      const nextSites = exists
        ? t.mandatorySites.filter(
            (s) => `${s.chain === 'VHH' ? 'VH' : s.chain}:${s.label.toUpperCase()}` !== normKey
          )
        : [...t.mandatorySites, { chain, label: label.toUpperCase(), rawLine: `${chain}:${label.toUpperCase()}` }];
      return {
        ...t,
        mandatoryFileName: nextSites.length > 0 ? t.mandatoryFileName || `${t.prefix}_mutation_sites.txt` : null,
        mandatorySites: nextSites,
      };
    });
  };

  const handleExportPresetJson = (abType: AntibodyType) => {
    const preset = abType === 'VHH' ? vhhPreset : vhvlPreset;
    const blob = new Blob([JSON.stringify({ antibodyType: abType, params: preset }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `abhumanize_${abType.toLowerCase()}_preset.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${abType} parameter preset JSON.`);
  };

  const handleImportPresetJson = async (abType: AntibodyType, file: File) => {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const incoming = parsed.params || parsed;
      const base = abType === 'VHH' ? DEFAULT_VHH_PARAMS : DEFAULT_VHVL_PARAMS;
      const merged: TargetPipelineParams = { ...base, ...incoming };
      if (abType === 'VHH') onUpdateVhhPreset(merged);
      else onUpdateVhvlPreset(merged);
      toast.success(`Imported ${abType} parameter preset.`);
    } catch {
      toast.error('Invalid JSON preset file.');
    }
  };

  const handleSubmitBatch = async () => {
    const cleanBatchId = batchId.trim();
    if (!/^[A-Za-z0-9._-]+$/.test(cleanBatchId)) {
      toast.error('Batch ID may only contain letters, digits, underscores, dots, or hyphens.');
      return;
    }
    if (enabledTargets.length === 0) {
      toast.error('Please select at least 1 valid target in the queue.');
      return;
    }
    if (totalErrors > 0) {
      toast.error(`${totalErrors} blocking preflight error(s) detected. Resolve them in Preflight Checks first.`);
      return;
    }
    if (!sshConnected) {
      toast.error('HPC cluster is not connected. Configure your SSH connection in Settings first.');
      onGoToSettings();
      return;
    }

    setSubmitting(true);
    try {
      const payloadTargets = enabledTargets.map((t) => {
        const meta = targetMetaMap.get(t.id)!;
        return {
          prefix: t.prefix,
          antibodyType: t.antibodyType,
          baseName: t.baseName,
          slurmTargetId: t.slurmTargetId,
          rawContent: t.rawContent,
          mandatorySitesText: serializeMutationSites(t.mandatorySites),
          selectedSitesContent: t.selectedSitesContent,
          effectiveParams: meta.effectiveParams,
        };
      });

      const res = await fetch('/api/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          batchId: cleanBatchId,
          toolchain: settings,
          targets: payloadTargets,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Batch submission failed');
      }

      toast.success(`Batch ${data.batchId} launched sequentially (${data.targetCount} target(s)).`);
      setBatchId(defaultBatchId());
      onSubmitted(data.batchId);
    } catch (err: any) {
      toast.error(err.message || 'Failed to submit batch.');
    } finally {
      setSubmitting(false);
    }
  };

  const buildPreviewEnvText = (target: TargetDraft, p: TargetPipelineParams) => {
    return [
      `# Target: ${target.prefix} (${target.antibodyType})`,
      `# Sequential Execution Order: #${enabledTargets.findIndex((x) => x.id === target.id) + 1}`,
      `SCRIPT_DIR="${settings.scriptDir}"`,
      `S1_RUN_TYPE="${p.s1RunType}"  S1_MAX_K=${p.s1MaxK}  S1_MODE="${p.s1Mode}"  S1_LIMIT=${p.s1Limit}  THREADS=${p.threads}`,
      `S2_MAX_VH=${p.s2MaxVh}  S2_MAX_VL=${p.s2MaxVl}  S2_MIN_MUTS=${p.s2MinMuts}  S2_MAX_MUTS=${p.s2MaxMuts}`,
      `S2_MAX_CLINICAL=${p.s2MaxClinicalCandidates}  S2_SWEET_SPOT_K=${p.s2SweetSpotK}  S2_SIGMA=${p.s2GaussianSigma}  S2_MIN_AF3=${p.s2MinAf3Score}  S2_MC_LIMIT=${p.s2McLimit}`,
      `S3_MSA_STRATEGY="${p.s3MsaStrategy}"  S3_TOP_N=${p.s3TopN}  S3_SWEET_SPOT_K=${p.s3SweetSpotK}  S3_SIGMA=${p.s3GaussianSigma}  S3_MIN_AF3=${p.s3MinAf3Score}`,
      `S4_PROGEN_MODEL="${p.s4ProgenModel}"  S4_PROGEN_DEVICE="${p.s4ProgenDevice}"  S4_ADA_WORKERS=${p.s4AdaWorkers}`,
      `S5_TOP_K=${p.s5TopK}  S5_SWEET_SPOT_K=${p.s5SweetSpotK}  S5_SIGMA=${p.s5GaussianSigma}`,
      `BASELINE_CPUS=${p.baselineCpus}  CPU_PARTITION="${settings.cpuPartition}"`,
    ].join('\n');
  };

  return (
    <div className="space-y-6">
      {/* Luminous Glacier-Cobalt Scientific Hero Command Banner */}
      <div className="tech-card tech-accent-bar relative rounded-2xl overflow-hidden bg-gradient-to-br from-white via-sky-50/40 to-blue-50/75">
        <img
          src={HERO_IMG}
          alt="Antibody Fab and VHH structural humanization ribbon model"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover object-right opacity-95 pointer-events-none select-none"
        />
        <div className="absolute inset-0 bg-gradient-to-r from-white via-white/94 to-white/15 pointer-events-none" />

        <div className="relative z-10 p-6 sm:p-7 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-2xl space-y-1.5">
              <p className="studio-kicker">
                AbHumanize Studio · {APP_VERSION} · Slurm HPC Workbench
              </p>
              <h1 className="studio-page-title text-2xl sm:text-[30px] leading-tight text-balance">
                Antibody Humanization Pipeline
              </h1>
              <p className="text-[13.5px] sm:text-sm text-slate-700 leading-relaxed">
                Five-stage computational engineering for VHH &amp; VHVL therapeutics — Vernier screening, MBE
                multi-body expansion, AlphaFold3 structural refinement, clinical immunogenicity profiling, and
                automated Dreamteam Word delivery.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              {onOpenHelp && (
                <button
                  type="button"
                  onClick={() => onOpenHelp('quickstart')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-[13px] font-semibold text-slate-700 bg-white/95 border border-slate-300/90 hover:border-blue-400 hover:text-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer shadow-2xs"
                  title="Open Pipeline & CDR Reference Guide"
                >
                  <BookOpen className="w-3.5 h-3.5 text-blue-600" />
                  Guide
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowGlobalPresets((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-4 py-2 text-[13px] font-semibold rounded-lg border transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                  showGlobalPresets
                    ? 'tech-glow-btn text-white border-transparent'
                    : 'bg-white/95 text-slate-800 border-slate-300/90 hover:border-blue-400 hover:text-blue-700 backdrop-blur-sm shadow-xs'
                }`}
              >
                <SlidersHorizontal className="w-4 h-4" />
                {showGlobalPresets ? 'Back to Target Queue' : 'Global VHH / VHVL Presets'}
              </button>

              <button
                type="button"
                onClick={handleSubmitBatch}
                disabled={submitting || enabledTargets.length === 0 || totalErrors > 0}
                className="tech-glow-btn inline-flex items-center gap-1.5 px-4 py-2 text-[13px] font-semibold text-white rounded-lg disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
              >
                {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                Submit Sequential Batch ({enabledTargets.length})
              </button>
            </div>
          </div>

          {/* Integrated Batch Configuration Strip */}
          <div className="pt-4 border-t border-slate-200/85 flex flex-wrap items-end justify-between gap-4">
            <div className="flex flex-wrap items-end gap-5">
              <div className="space-y-1">
                <div className="flex items-center gap-1.5">
                  <label htmlFor="batch-id-input" className="text-xs font-bold text-slate-800">
                    Batch ID
                  </label>
                  <InfoTooltip
                    title="批次名称 (Batch ID)"
                    meaning="用于在远程 HPC 集群上创建独立的批次隔离沙盒目录，避免多轮实验互相覆盖。"
                    method="提交后系统将在远程工作空间为当前批次自动创建独立沙盒目录与各靶点专属运行配置，互不干扰。"
                    recommended="建议保留默认时间戳命名，或附加项目代号（仅限字母、数字、下划线、点或短横线）。"
                    example="ab_humanize_20261125_PD1_VHH"
                  />
                </div>
                <input
                  id="batch-id-input"
                  type="text"
                  value={batchId}
                  onChange={(e) => setBatchId(e.target.value)}
                  className="w-72 px-3 py-1.5 text-[13px] font-mono text-slate-950 bg-white border border-slate-300 rounded-lg shadow-2xs focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                />
              </div>

              <div className="pb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] font-mono tabular-nums text-slate-700">
                <span className="inline-flex items-center gap-1.5">
                  <span className="text-slate-600">Scheduler:</span>
                  <span className="text-slate-950 font-bold">Strictly Sequential</span>
                  <InfoTooltip
                    title="严格顺序批调度模式 (Sequential)"
                    meaning="批次内所有勾选靶点按队列优先级从 #1 到末尾严格串行执行，杜绝多靶点同时抢占 Slurm GPU 卡与共享存储 I/O。"
                    method="远程顺序调度器完整跑完靶点 #1 的 5 个阶段后，静默冷却指定秒数，再自动启动靶点 #2。"
                    recommended="可通过队列中的上下箭头调整执行顺序，把最紧急的靶点排在 #1。"
                  />
                </span>
                <span className="text-slate-300">·</span>
                <span>Cooldown {settings.cooldownSeconds}s</span>
                <span className="text-slate-300">·</span>
                <span className="text-slate-600 truncate max-w-[320px]" title={`${settings.remoteBasePath}/jobs/${batchId}`}>
                  {settings.remoteBasePath}/jobs/{batchId || '...'}
                </span>
              </div>
            </div>

            {targets.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] font-mono tabular-nums bg-white/95 backdrop-blur-md px-4 py-1.5 rounded-lg border border-blue-200/80 shadow-2xs">
                <span className="text-slate-700">
                  Active <strong className="text-slate-950">{enabledTargets.length}</strong>/{targets.length}
                </span>
                <span className="text-slate-700">
                  VHH <strong className="text-slate-950">{enabledTargets.filter((t) => t.antibodyType === 'VHH').length}</strong>
                  {' · '}
                  VHVL <strong className="text-slate-950">{enabledTargets.filter((t) => t.antibodyType === 'VHVL').length}</strong>
                </span>
                <span className="text-slate-700">
                  Est. S1 <strong className="text-blue-700">{totalEstS1.toLocaleString()}</strong> JSON
                </span>
                {totalErrors > 0 ? (
                  <span className="text-rose-700 font-bold">✕ {totalErrors} Blocking Error(s)</span>
                ) : (
                  <span className="text-emerald-700 font-bold">✓ Preflight Clear</span>
                )}
                {totalWarnings > 0 && <span className="text-amber-700 font-semibold">▲ {totalWarnings} Warning(s)</span>}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Global Preset Editor View */}
      {showGlobalPresets ? (
        <div className="tech-card tech-accent-bar rounded-2xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
            <div>
              <h2 className="text-base sm:text-[17px] font-bold text-slate-950">Global Antibody Type Default Presets</h2>
              <p className="text-[13px] text-slate-600 mt-0.5">
                All queued VHH and VHVL targets inherit these defaults unless overridden per target. Presets persist locally and support JSON import/export.
              </p>
            </div>
            <div className="inline-flex p-1 bg-slate-100 rounded-lg border border-slate-200">
              {(['VHH', 'VHVL'] as AntibodyType[]).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setPresetTab(t)}
                  className={`px-3.5 py-1.5 text-[13px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    presetTab === t ? 'bg-white text-slate-950 shadow-xs' : 'text-slate-600 hover:text-slate-950'
                  }`}
                >
                  {t === 'VHH' ? 'VHH Nanobody Preset' : 'VHVL Dual-Chain Preset'}
                </button>
              ))}
            </div>
          </div>

          {presetTab === 'VHH' ? (
            <ParameterPanel
              title="VHH Single-Domain Default Pipeline Parameters"
              subtitle="Default VHH single-domain screening bounds (max_vh=11, max_vl=1, min_muts=3, max_muts=11)"
              params={vhhPreset}
              isVhh={true}
              onChange={(patch) => onUpdateVhhPreset({ ...vhhPreset, ...patch })}
              onReset={() => {
                onUpdateVhhPreset({ ...DEFAULT_VHH_PARAMS });
                toast.success('Restored VHH default parameters.');
              }}
              onExportJson={() => handleExportPresetJson('VHH')}
              onImportJson={(file) => handleImportPresetJson('VHH', file)}
            />
          ) : (
            <ParameterPanel
              title="VHVL Dual-Chain Default Pipeline Parameters"
              subtitle="Default VHVL dual-chain screening bounds (max_vh=7, max_vl=7, min_muts=1, max_muts=12)"
              params={vhvlPreset}
              isVhh={false}
              onChange={(patch) => onUpdateVhvlPreset({ ...vhvlPreset, ...patch })}
              onReset={() => {
                onUpdateVhvlPreset({ ...DEFAULT_VHVL_PARAMS });
                toast.success('Restored VHVL default parameters.');
              }}
              onExportJson={() => handleExportPresetJson('VHVL')}
              onImportJson={(file) => handleImportPresetJson('VHVL', file)}
            />
          )}
        </div>
      ) : (
        /* Main Batch Workbench — Stacked Architecture: Intake + Queue on Top, Full-Width Inspector on Bottom */
        <div className="space-y-6">
          {/* Top Row: Intake Zone (left) + Sequential Execution Queue (right) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* Drag-and-Drop Multi-File Intake */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                if (e.dataTransfer.files?.length) {
                  handleFilesSelected(e.dataTransfer.files);
                }
              }}
              className={`lg:col-span-4 tech-card rounded-2xl p-5 transition-all border-dashed flex flex-col justify-between gap-4 ${
                isDragging
                  ? 'border-blue-500 bg-blue-50/60 ring-2 ring-blue-500/20'
                  : 'border-slate-300/95 hover:border-blue-400'
              }`}
            >
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-200/80 text-blue-700 flex items-center justify-center shrink-0">
                  <Upload className="w-4 h-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <h2 className="text-[14px] font-bold text-slate-950">
                      Target Sequences &amp; Sites
                    </h2>
                    <InfoTooltip
                      title="自动识别 VHH/VHVL 与强制位点配对"
                      meaning="支持一次拖入多份标准 5 行比对文件 (.txt)、强制位点文件 (*_mutation_sites.txt)、整个文件夹或 .zip 压缩包。"
                      method="系统自动根据文件内是否包含 VL 轻链块识别 VHH 或 VHVL，并按文件名前缀将 <prefix>_mutation_sites.txt 与 <prefix>.txt 自动配对绑定。"
                      recommended="建议直接将 Targets 与 Mutation 两个目录打包为 .zip 或一起拖入，一步完成批量建队。"
                      example="Target_A_VHH.txt + Target_A_VHH_mutation_sites.txt"
                    />
                  </div>
                  <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                    Drop .txt alignments, folders, or .zip archives. Auto-detects VHH/VHVL and pairs prefix-matched mutation files.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 hover:border-slate-400 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Files / ZIP
                </button>
                <button
                  type="button"
                  onClick={() => folderInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 hover:border-slate-400 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  Folder
                </button>
                <button
                  type="button"
                  onClick={handleLoadSamples}
                  disabled={loadingSamples}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100/80 rounded-lg whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                >
                  {loadingSamples ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Layers className="w-3.5 h-3.5" />
                  )}
                  Load Samples (/input)
                </button>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".txt,.zip"
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) handleFilesSelected(e.target.files);
                  e.target.value = '';
                }}
              />
              <input
                ref={folderInputRef}
                type="file"
                multiple
                {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
                className="hidden"
                onChange={(e) => {
                  if (e.target.files) handleFilesSelected(e.target.files);
                  e.target.value = '';
                }}
              />
            </div>

            {/* Sequential Target Queue List (Spacious Horizontal Table) */}
            <div className="lg:col-span-8 tech-card rounded-2xl overflow-hidden flex flex-col">
              <div className="px-5 py-3.5 border-b border-slate-200/85 flex items-center justify-between gap-2 bg-gradient-to-r from-slate-50/90 via-white to-sky-50/40">
                <div className="flex items-center gap-2">
                  <h2 className="text-[14px] font-bold text-slate-950">Sequential Execution Queue</h2>
                  <span className="text-xs font-mono font-semibold text-slate-600 tabular-nums">
                    ({targets.length})
                  </span>
                  <InfoTooltip
                    title="顺序执行队列与优先级"
                    meaning="已勾选的靶点将严格按照从上到下（#1 → #N）的顺序在远程队列中逐个串行执行。"
                    method="点击任意行即可在下方全宽工作区检视序列对齐与参数；右侧 ↑ / ↓ 按钮可调整执行先后顺序。"
                    recommended="建议把最急需交付结果或体积较小的靶点排在最前面。"
                  />
                </div>
                {targets.length > 0 && (
                  <div className="flex items-center gap-2.5 text-xs font-medium">
                    <button
                      type="button"
                      onClick={() => {
                        const allOn = targets.every((t) => t.enabled);
                        setTargets((prev) => prev.map((t) => ({ ...t, enabled: !allOn })));
                      }}
                      className="text-slate-700 hover:text-blue-700 cursor-pointer"
                    >
                      {targets.every((t) => t.enabled) ? 'Deselect All' : 'Select All'}
                    </button>
                    <span className="text-slate-300">·</span>
                    <button
                      type="button"
                      onClick={() => {
                        setTargets([]);
                        setSelectedId(null);
                        setPendingMutations({});
                      }}
                      className="text-rose-700 hover:text-rose-900 cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>

              {targets.length === 0 ? (
                <div className="px-5 py-10 text-center space-y-1.5 flex-1 flex flex-col items-center justify-center">
                  <p className="text-sm font-semibold text-slate-800">Execution queue is empty</p>
                  <p className="text-xs text-slate-600 leading-relaxed max-w-md">
                    Drop standard 5-line antibody alignment files on the left, or click{' '}
                    <span className="font-semibold text-blue-700">Load Samples (/input)</span> to inspect sample VHH &amp; VHVL runs.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-100 max-h-[250px] overflow-y-auto">
                  {targets.map((target, index) => {
                    const meta = targetMetaMap.get(target.id)!;
                    const isSelected = selectedTarget?.id === target.id;
                    const orderNum = enabledTargets.findIndex((x) => x.id === target.id) + 1;

                    return (
                      <div
                        key={target.id}
                        onClick={() => setSelectedId(target.id)}
                        className={`px-5 py-3 transition-all cursor-pointer flex flex-wrap items-center justify-between gap-3 ${
                          isSelected
                            ? 'bg-gradient-to-r from-blue-50/90 via-sky-50/50 to-white ring-1 ring-inset ring-blue-300/80'
                            : 'hover:bg-slate-50/90'
                        } ${!target.enabled ? 'opacity-55' : ''}`}
                      >
                        <div className="flex items-center gap-3 min-w-0 flex-1">
                          <input
                            type="checkbox"
                            checked={target.enabled}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) =>
                              updateTarget(target.id, (t) => ({ ...t, enabled: e.target.checked }))
                            }
                            className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer shrink-0"
                          />
                          {target.enabled ? (
                            <span className="text-xs font-mono text-blue-700 font-bold tabular-nums w-6 shrink-0">
                              #{orderNum}
                            </span>
                          ) : (
                            <span className="text-xs font-mono text-slate-400 w-6 shrink-0">—</span>
                          )}
                          <p className="text-[13.5px] font-bold font-mono text-slate-950 truncate">
                            {target.prefix}
                          </p>
                          <span className="text-xs font-mono font-semibold text-slate-700 shrink-0">
                            {target.antibodyType}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums shrink-0">
                          <span className="text-slate-700">
                            Locked <strong className="text-slate-950">{target.mandatorySites.length}</strong>
                          </span>
                          <span className="text-slate-700">
                            S1 ≈ <strong className="text-blue-700">{meta.estS1}</strong>
                          </span>
                          {meta.overrideCount > 0 && (
                            <span className="text-blue-700 font-semibold">
                              {meta.overrideCount} override(s)
                            </span>
                          )}
                          <span className="min-w-[82px] text-right">
                            {meta.errorCount > 0 ? (
                              <span className="text-rose-700 font-bold">✕ {meta.errorCount} err</span>
                            ) : meta.warningCount > 0 ? (
                              <span className="text-amber-700 font-semibold">▲ {meta.warningCount} warn</span>
                            ) : (
                              <span className="text-emerald-700 font-bold">✓ Ready</span>
                            )}
                          </span>

                          {/* Priority reorder & delete controls */}
                          <div
                            className="flex items-center gap-1 pl-2 border-l border-slate-200"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <button
                              type="button"
                              title="Move up in sequential order"
                              disabled={index === 0}
                              onClick={() => moveTarget(index, -1)}
                              className="p-1 text-slate-500 hover:text-slate-950 disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowUp className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Move down in sequential order"
                              disabled={index === targets.length - 1}
                              onClick={() => moveTarget(index, 1)}
                              className="p-1 text-slate-500 hover:text-slate-950 disabled:opacity-30 cursor-pointer"
                            >
                              <ArrowDown className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              title="Remove from queue"
                              onClick={() => removeTarget(target.id)}
                              className="p-1 text-slate-500 hover:text-rose-700 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Bottom Full-Width Row: Selected Target Detail Workspace & Sequence Alignment Inspector */}
          <div className="w-full min-w-0">
            {!selectedTarget || !selectedMeta ? (
              <div className="tech-card tech-accent-bar rounded-2xl p-12 text-center space-y-2.5">
                <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-blue-50 to-cyan-50 border border-blue-200 text-blue-600 mx-auto flex items-center justify-center mb-1">
                  <Dna className="w-5 h-5" />
                </div>
                <p className="text-[15px] font-bold text-slate-900">
                  Select a target from the queue above to inspect sequences, locked sites, and pipeline parameters
                </p>
                <p className="text-[13px] text-slate-600 max-w-xl mx-auto leading-relaxed">
                  Full-width sequence alignment viewer for parental vs. humanized chains — adjust residue row width smoothly,
                  click residues to lock mandatory back-mutations, override Stage 1–5 parameters, and verify 6-point preflight checks.
                </p>
              </div>
            ) : (
              <div className="tech-card tech-accent-bar rounded-2xl overflow-hidden">
                {/* Target Telemetry Header Deck */}
                <div className="px-6 py-4 bg-gradient-to-r from-white via-sky-50/40 to-blue-50/50 border-b border-slate-200/85 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3.5 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-600 to-cyan-500 text-white flex items-center justify-center shadow-[0_6px_14px_-4px_rgba(37,99,235,0.45)] shrink-0">
                        <Dna className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-baseline gap-2.5">
                          <h2 className="text-lg font-extrabold font-mono text-slate-950 tracking-tight truncate">
                            {selectedTarget.prefix}
                          </h2>
                          <span className="text-xs font-mono font-bold text-blue-700">
                            {selectedTarget.antibodyType}
                          </span>
                          <span className="text-xs font-mono font-medium text-slate-600">
                            · Slurm ID {selectedTarget.slurmTargetId}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 font-mono truncate mt-0.5">
                          Mutation Binding:{' '}
                          <span className="text-slate-900 font-medium">
                            {selectedTarget.mandatoryFileName || 'Dynamic (click residues below to lock)'}
                          </span>
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowEnvPreview(true)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-semibold text-slate-800 bg-white border border-slate-300 hover:border-blue-400 hover:text-blue-700 rounded-lg shadow-2xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <FileCode2 className="w-4 h-4 text-blue-600" />
                      Preview Config
                    </button>
                  </div>

                  {/* Precision 4-Tile Target Telemetry HUD */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 bg-white border border-slate-200/90 rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-slate-200/90 overflow-hidden">
                    <div className="px-4 py-2.5">
                      <p className="text-[11px] font-semibold text-slate-600">
                        Chain Format
                      </p>
                      <p className="text-sm font-mono font-bold text-slate-950 mt-0.5 tabular-nums">
                        {selectedTarget.antibodyType}{' '}
                        <span className="font-medium text-slate-600 text-xs">
                          ({selectedTarget.vh?.origSeq.length || 0}
                          {selectedTarget.vl ? ` + ${selectedTarget.vl.origSeq.length}` : ''} aa)
                        </span>
                      </p>
                    </div>
                    <div className="px-4 py-2.5">
                      <p className="text-[11px] font-semibold text-slate-600">
                        Locked Sites
                      </p>
                      <p
                        className={`text-sm font-mono font-bold mt-0.5 tabular-nums ${
                          selectedTarget.mandatorySites.length > 0 ? 'text-blue-700' : 'text-slate-800'
                        }`}
                      >
                        {selectedTarget.mandatorySites.length}{' '}
                        <span className="font-medium text-slate-600 text-xs">mandatory</span>
                      </p>
                    </div>
                    <div className="px-4 py-2.5">
                      <p className="text-[11px] font-semibold text-slate-600 inline-flex items-center gap-1">
                        Est. S1 Compute
                        <InfoTooltip
                          title="Stage 1 预估 AF3 JSON 算力量"
                          meaning="根据当前靶点的候选差异位点数、s1RunType、max_k 与 mode 预估第一阶段生成的 AlphaFold3 折叠任务总数。"
                          recommended="常规 max_k=1 约 15–45 个任务，数分钟内完成；若超过 300 建议缩小 mode 或保持 max_k=1。"
                          size={12}
                        />
                      </p>
                      <p className="text-sm font-mono font-bold text-slate-950 mt-0.5 tabular-nums">
                        {selectedMeta.estS1.toLocaleString()}{' '}
                        <span className="font-medium text-slate-600 text-xs">AF3 JSON</span>
                      </p>
                    </div>
                    <div className="px-4 py-2.5">
                      <p className="text-[11px] font-semibold text-slate-600 inline-flex items-center gap-1">
                        Preflight Gate
                        <InfoTooltip
                          title="提交前 6 项防坑体检门禁"
                          meaning="自动校验比对格式、链长、Slurm ID、强制位点坐标、Stage 2 突变边界与算力规模。存在红色 Blocking 项时禁止提交，可在 Preflight Checks 标签一键修复。"
                          size={12}
                        />
                      </p>
                      <p className="text-sm font-mono font-bold mt-0.5 tabular-nums">
                        {selectedMeta.errorCount > 0 ? (
                          <span className="text-rose-700">✕ {selectedMeta.errorCount} Blocking</span>
                        ) : selectedMeta.warningCount > 0 ? (
                          <span className="text-amber-700">▲ {selectedMeta.warningCount} Warning</span>
                        ) : (
                          <span className="text-emerald-700">✓ All 6 Passed</span>
                        )}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Segmented Inspector Control Rail */}
                <div className="px-6 py-3 border-b border-slate-200/85 bg-slate-50/75">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 p-1 bg-slate-200/65 rounded-xl border border-slate-200/90">
                    {(
                      [
                        {
                          key: 'alignment' as const,
                          icon: Dna,
                          label: 'Sequence & Sites',
                          metric: `${selectedTarget.mandatorySites.length} locked`,
                        },
                        {
                          key: 'params' as const,
                          icon: SlidersHorizontal,
                          label: 'Target Overrides',
                          metric:
                            selectedMeta.overrideCount > 0
                              ? `${selectedMeta.overrideCount} custom`
                              : 'preset',
                        },
                        {
                          key: 'preflight' as const,
                          icon: ShieldCheck,
                          label: 'Preflight Checks',
                          metric:
                            selectedMeta.errorCount > 0
                              ? `${selectedMeta.errorCount} err`
                              : selectedMeta.warningCount > 0
                                ? `${selectedMeta.warningCount} warn`
                                : 'clear',
                        },
                      ] as const
                    ).map((tab) => {
                      const Icon = tab.icon;
                      const active = inspectorTab === tab.key;
                      return (
                        <button
                          key={tab.key}
                          type="button"
                          onClick={() => setInspectorTab(tab.key)}
                          className={`flex items-center justify-center gap-2 px-3.5 py-2 text-[13px] font-semibold rounded-lg transition-all whitespace-nowrap cursor-pointer ${
                            active
                              ? 'bg-white text-blue-700 shadow-xs ring-1 ring-blue-300/90'
                              : 'text-slate-700 hover:text-slate-950 hover:bg-white/60'
                          }`}
                        >
                          <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-600' : 'text-slate-500'}`} />
                          <span>{tab.label}</span>
                          <span
                            className={`text-xs font-mono tabular-nums ${
                              tab.key === 'preflight' && selectedMeta.errorCount > 0
                                ? 'text-rose-700 font-bold'
                                : active
                                  ? 'text-blue-600'
                                  : 'text-slate-500'
                            }`}
                          >
                            · {tab.metric}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Tab Body */}
                <div className="p-6">
                  {inspectorTab === 'alignment' && (
                    <div className="space-y-6">
                      <AlignmentInspector
                        antibodyType={selectedTarget.antibodyType}
                        vh={selectedTarget.vh}
                        vl={selectedTarget.vl}
                        mandatorySites={selectedTarget.mandatorySites}
                        s1Mode={selectedMeta.effectiveParams.s1Mode}
                        onToggleMandatorySite={handleToggleMandatorySite}
                      />

                      {/* Raw Mandatory Mutation Sites Editor */}
                      <div className="pt-5 border-t border-slate-200 grid grid-cols-1 md:grid-cols-2 gap-5">
                        <div className="space-y-2">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[13px] font-bold text-slate-900">
                                Mandatory Back-Mutation Sites
                              </span>
                              <InfoTooltip
                                title="强制回复突变位点"
                                meaning="硬锁定必须在重组阶段强制回复为母本氨基酸的关键框架 / Vernier 位点，防止重要支撑位点被丢失。"
                                method="在上方序列视图中点击高亮残基，或直接在此文本框按行输入，提交时将自动同步至该靶点的强制突变配置中（详细命名规则见 Help 帮助中心）。"
                                recommended="通常仅锁定已知对 CDR 构象至关重要的 1–4 个核心 Vernier 位点；过多锁定会降低人源化率且要求提高 Stage 2 的 max_vh / min_muts。"
                                example={'VHH:F27E\nVHH:A93T（双链可写 VH:R72V / VL:Y36F）'}
                              />
                            </div>
                            {selectedTarget.mandatorySites.length > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  updateTarget(selectedTarget.id, (t) => ({
                                    ...t,
                                    mandatoryFileName: null,
                                    mandatorySites: [],
                                  }))
                                }
                                className="text-xs font-semibold text-rose-700 hover:text-rose-900 cursor-pointer"
                              >
                                Clear All
                              </button>
                            )}
                          </div>
                          <textarea
                            rows={4}
                            value={serializeMutationSites(selectedTarget.mandatorySites)}
                            onChange={(e) => {
                              const parsed = parseMutationSitesFile(e.target.value);
                              updateTarget(selectedTarget.id, (t) => ({
                                ...t,
                                mandatoryFileName:
                                  parsed.length > 0 ? t.mandatoryFileName || `${t.prefix}_mutation_sites.txt` : null,
                                mandatorySites: parsed,
                              }));
                            }}
                            placeholder={
                              selectedTarget.antibodyType === 'VHH'
                                ? 'One site per line, e.g.:\nVHH:F27E\nVHH:A93T'
                                : 'One site per line, e.g.:\nVH:R72V\nVL:Y36F'
                            }
                            className="w-full px-3.5 py-2.5 text-[13px] font-mono text-slate-900 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600"
                          />
                        </div>

                        {selectedMeta.effectiveParams.s1RunType === 'single_combination' ? (
                          <div className="space-y-2">
                            <span className="text-[13px] font-bold text-slate-900">
                              Curated Site List (Single-Combination Mode)
                            </span>
                            <textarea
                              rows={4}
                              value={selectedTarget.selectedSitesContent || ''}
                              onChange={(e) =>
                                updateTarget(selectedTarget.id, (t) => ({
                                  ...t,
                                  selectedSitesContent: e.target.value,
                                }))
                              }
                              placeholder="Paste curated site list when s1RunType=single_combination..."
                              className="w-full px-3.5 py-2.5 text-[13px] font-mono text-slate-900 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:border-blue-600"
                            />
                          </div>
                        ) : (
                          <div className="bg-slate-50/90 border border-slate-200 rounded-xl p-4 text-[13px] text-slate-700 space-y-1.5">
                            <p className="font-bold text-slate-900">Two-Way Residue Synchronization</p>
                            <p className="leading-relaxed">
                              Clicking highlighted back-mutation residues in the sequence viewer above or editing the
                              box on the left stays synchronized and automatically applies these mandatory sites across
                              recombination and final report generation.
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {inspectorTab === 'params' && (
                    <ParameterPanel
                      title={`${selectedTarget.prefix} Parameter Overrides`}
                      subtitle={`Inherits ${selectedTarget.antibodyType} global preset by default. Fields marked with * are overridden for this target.`}
                      params={selectedMeta.effectiveParams}
                      basePreset={selectedMeta.basePreset}
                      isVhh={selectedTarget.antibodyType === 'VHH'}
                      compact={false}
                      onChange={(patch) =>
                        updateTarget(selectedTarget.id, (t) => ({
                          ...t,
                          paramOverrides: { ...t.paramOverrides, ...patch },
                        }))
                      }
                      onReset={() => {
                        updateTarget(selectedTarget.id, (t) => ({ ...t, paramOverrides: {} }));
                        toast.success(`Reset ${selectedTarget.prefix} back to global preset.`);
                      }}
                    />
                  )}

                  {inspectorTab === 'preflight' && (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
                        <div className="flex items-center gap-1.5">
                          <p className="text-xs font-semibold text-slate-900">
                            6-Point Automated Preflight Validation
                          </p>
                          <InfoTooltip
                            title="提交前 6 项防坑自动体检"
                            meaning="在通过 SSH 提交集群前本地预检所有靶点，提前拦截会导致 Slurm 静默报错的常见问题。"
                            method="涵盖 6 大项：① 5 行比对格式完整性；② 母本与人源化链长一致性；③ 靶点重名及 Slurm 8 字符 ID 冲突；④ 强制突变位点坐标与氨基酸真实性校验；⑤ Stage 2 突变上下限区间合理性；⑥ Stage 1 算力 JSON 规模评估。"
                            recommended="存在 [Blocking] 红色阻塞项时必须修复才能提交；带“自动修复”按钮的提示项支持一键修正参数。"
                          />
                        </div>
                        <span className="text-[11px] font-mono text-slate-500">
                          Format · Lengths · Slurm ID · Mandatory Sites · Bounds · Compute
                        </span>
                      </div>

                      {selectedMeta.issues.length === 0 ? (
                        <div className="py-8 flex flex-col items-center justify-center text-center gap-2 bg-emerald-50/40 border border-emerald-200 rounded-lg">
                          <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                          <p className="text-xs font-semibold text-emerald-800">
                            All 6 preflight checks passed — sequences and parameters are consistent.
                          </p>
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg overflow-hidden">
                          {selectedMeta.issues.map((issue, idx) => (
                            <div
                              key={`${issue.code}_${idx}`}
                              className="p-3.5 flex flex-wrap items-center justify-between gap-3 bg-white"
                            >
                              <div className="flex items-start gap-2.5 min-w-0">
                                {issue.severity === 'error' ? (
                                  <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                                ) : (
                                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                                )}
                                <div className="min-w-0">
                                  <p
                                    className={`text-xs font-medium ${
                                      issue.severity === 'error' ? 'text-rose-800' : 'text-amber-800'
                                    }`}
                                  >
                                    {issue.severity === 'error' ? '[Blocking] ' : '[Warning] '}
                                    {issue.message}
                                  </p>
                                  <p className="text-[11px] font-mono text-slate-400 mt-0.5">{issue.code}</p>
                                </div>
                              </div>

                              {issue.autoFix && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    updateTarget(selectedTarget.id, (t) => ({
                                      ...t,
                                      paramOverrides: { ...t.paramOverrides, ...issue.autoFix!.patch },
                                    }));
                                    toast.success(`Applied auto-fix: ${issue.autoFix!.label}`);
                                  }}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                                >
                                  <Wrench className="w-3 h-3" />
                                  {issue.autoFix.label}
                                </button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* pipeline.env Preview Modal */}
      {showEnvPreview && selectedTarget && selectedMeta && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
          onClick={() => setShowEnvPreview(false)}
        >
          <div
            className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full overflow-hidden shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Target Run Configuration · {selectedTarget.prefix}
                </h3>
                <p className="text-xs text-slate-500">
                  Generated automatically for this target when submitting the batch to HPC.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowEnvPreview(false)}
                className="p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <pre className="p-5 bg-slate-50 text-slate-800 text-xs font-mono overflow-x-auto leading-relaxed border-y border-slate-100">
              {buildPreviewEnvText(selectedTarget, selectedMeta.effectiveParams)}
            </pre>
            <div className="px-5 py-3 border-t border-slate-200 flex justify-end bg-slate-50">
              <button
                type="button"
                onClick={() => setShowEnvPreview(false)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
