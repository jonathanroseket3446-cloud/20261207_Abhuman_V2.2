import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Box, Filter, Pin, Radar as RadarIcon, RotateCcw, X } from 'lucide-react';
import { CandidateRow } from '../types';
import { CDR_COLOR_MAP } from '../utils/cdrColors';
import InfoTooltip from './InfoTooltip';

interface DreamteamChartsPanelProps {
  datasetKey?: string;
  rows: CandidateRow[];
  selectedRow: CandidateRow | null;
  isVhh?: boolean;
  radarKeys?: string[] | null;
  onChangeRadarKeys?: (keys: string[]) => void;
  onToggleRadar?: (row: CandidateRow) => void;
  activeKFilter?: string;
  onFilterK?: (k: number) => void;
  onClearKFilter?: () => void;
  chartsUseFiltered?: boolean;
  hasActiveFilters?: boolean;
  totalRetainedCount?: number;
  filteredCount?: number;
  onToggleChartsScope?: (useFiltered: boolean) => void;
  onSelectRow: (row: CandidateRow) => void;
  onOpen3D: (row: CandidateRow) => void;
}

const RADAR_PALETTE = ['#2563EB', '#06B6D4', '#10B981', '#8B5CF6', '#D97706'];

export function chartRowKey(r: CandidateRow): string {
  return `${r.CleanNo}__${r.Name}`;
}

function formatShortNo(r: CandidateRow): string {
  const num = Number(r.CleanNo);
  if (Number.isFinite(num) && num > 0) {
    return String(num).padStart(4, '0');
  }
  return r.CleanNo ? r.CleanNo.slice(-4) : r.No || '—';
}

function shortVariantLabel(r: CandidateRow): string {
  if (r.baselineType === 'Parental_Murine') return '0001 Parental';
  if (r.baselineType === 'Humanized_Original') return '0002 Humanized';
  return `#${formatShortNo(r)} (K=${r.Mut_Count})`;
}

function computeNiceDomain(
  values: number[],
  padRatio = 0.08,
  floor?: number,
  ceil?: number
): [number, number] {
  if (values.length === 0) return [0, 1];
  let min = Math.min(...values);
  let max = Math.max(...values);
  if (min === max) {
    const delta = Math.abs(min) > 1 ? Math.abs(min) * 0.06 : 0.25;
    min -= delta;
    max += delta;
  } else {
    const span = max - min;
    min -= span * padRatio;
    max += span * padRatio;
  }
  if (floor !== undefined) min = Math.max(floor, min);
  if (ceil !== undefined) max = Math.min(ceil, max);
  return [Number(min.toFixed(4)), Number(max.toFixed(4))];
}

function heatCellClass(val: number | null, isCa: boolean): string {
  if (val === null || !Number.isFinite(val)) {
    return 'bg-slate-50 text-slate-400 border-slate-200';
  }
  const t1 = isCa ? 0.25 : 0.45;
  const t2 = isCa ? 0.5 : 0.85;
  const t3 = isCa ? 0.85 : 1.3;
  if (val === 0) return 'bg-slate-100 text-slate-600 border-slate-200';
  if (val <= t1) return 'bg-emerald-100 text-emerald-950 border-emerald-300';
  if (val <= t2) return 'bg-cyan-100 text-cyan-950 border-cyan-300';
  if (val <= t3) return 'bg-amber-100 text-amber-950 border-amber-300';
  return 'bg-rose-100 text-rose-950 border-rose-300';
}

const LegendDots: React.FC<{ showActive?: boolean }> = ({ showActive }) => (
  <div className="flex flex-wrap items-center gap-2.5 text-[11px] font-mono text-slate-600">
    <span className="inline-flex items-center gap-1">
      <span className="w-2 h-2 rounded-full bg-rose-600 inline-block" /> 0001
    </span>
    <span className="inline-flex items-center gap-1">
      <span className="w-2 h-2 rounded-full bg-amber-600 inline-block" /> 0002
    </span>
    <span className="inline-flex items-center gap-1">
      <span className="w-2 h-2 rounded-full bg-blue-600 inline-block" /> Variant
    </span>
    {showActive && (
      <span className="inline-flex items-center gap-1">
        <span className="w-2 h-2 rounded-full bg-cyan-500 inline-block" /> Selected
      </span>
    )}
  </div>
);

export default function DreamteamChartsPanel({
  datasetKey,
  rows,
  selectedRow,
  isVhh: isVhhProp,
  radarKeys: controlledRadarKeys,
  onChangeRadarKeys,
  onToggleRadar,
  activeKFilter,
  onFilterK,
  onClearKFilter,
  chartsUseFiltered,
  hasActiveFilters,
  totalRetainedCount,
  filteredCount,
  onToggleChartsScope,
  onSelectRow,
  onOpen3D,
}: DreamteamChartsPanelProps) {
  const [heatmapMode, setHeatmapMode] = useState<'all_atom' | 'ca'>('all_atom');
  const [heatmapScope, setHeatmapScope] = useState<'top12' | 'top25' | 'all'>('top12');
  const [zoomVariantsOnly, setZoomVariantsOnly] = useState(false);
  const [hiddenKs, setHiddenKs] = useState<number[]>([]);
  const [internalRadarKeys, setInternalRadarKeys] = useState<string[] | null>(null);

  useEffect(() => {
    setHiddenKs([]);
    setZoomVariantsOnly(false);
    setInternalRadarKeys(null);
  }, [datasetKey]);

  const parentalRow = useMemo(
    () => rows.find((r) => r.baselineType === 'Parental_Murine') ?? null,
    [rows]
  );
  const humanizedRow = useMemo(
    () => rows.find((r) => r.baselineType === 'Humanized_Original') ?? null,
    [rows]
  );

  const hasDockQ = useMemo(
    () => rows.some((r) => r.AF3_DockQ !== null && r.AF3_DockQ > 0),
    [rows]
  );
  const isVhh = isVhhProp ?? !rows.some((r) => Boolean(r.VL && r.VL.trim()));
  const useDockQ = !isVhh && hasDockQ;

  const hasAda = useMemo(
    () => rows.some((r) => r.Predicted_ADA_Rate !== null),
    [rows]
  );
  const hasDrb1 = useMemo(
    () => rows.some((r) => r.Global_DRB1_Score !== null),
    [rows]
  );

  // Z-order: variants underneath, 0002/0001 baselines above, active selected row on top
  const zOrderRank = (r: CandidateRow): number => {
    if (selectedRow && selectedRow.CleanNo === r.CleanNo && selectedRow.Name === r.Name) return 3;
    if (r.baselineType === 'Parental_Murine') return 2;
    if (r.baselineType === 'Humanized_Original') return 1;
    return 0;
  };

  const dotColor = (r: CandidateRow) => {
    if (selectedRow && selectedRow.CleanNo === r.CleanNo && selectedRow.Name === r.Name) {
      return '#06B6D4';
    }
    if (r.baselineType === 'Parental_Murine') return '#E11D48';
    if (r.baselineType === 'Humanized_Original') return '#D97706';
    return '#2563EB';
  };

  const dotRadius = (r: CandidateRow) => {
    if (selectedRow && selectedRow.CleanNo === r.CleanNo && selectedRow.Name === r.Name) return 7.5;
    if (r.isBaseline) return 6.5;
    return 4.8;
  };

  // ── Chart 1: Stage 3 Structural Fidelity (AF3_total_CDR_RMSD vs AF3_DockQ or AF3_pLDDT) ──
  const structScatter = useMemo(() => {
    return rows
      .filter((r) => {
        if (zoomVariantsOnly && r.baselineType === 'Parental_Murine') return false;
        return (
          r.AF3_total_CDR_RMSD !== null &&
          (useDockQ ? r.AF3_DockQ !== null : r.AF3_pLDDT !== null)
        );
      })
      .slice(0, 600)
      .sort((a, b) => zOrderRank(a) - zOrderRank(b))
      .map((r) => ({
        x: r.AF3_total_CDR_RMSD!,
        y: useDockQ ? r.AF3_DockQ! : r.AF3_pLDDT!,
        row: r,
      }));
  }, [rows, useDockQ, zoomVariantsOnly, selectedRow]);

  const structDomains = useMemo(() => {
    const xs = structScatter.map((d) => d.x);
    const ys = structScatter.map((d) => d.y);
    return {
      x: computeNiceDomain(xs, 0.08, 0),
      y: useDockQ
        ? computeNiceDomain(ys, 0.12, 0, 1.005)
        : computeNiceDomain(ys, 0.12, 0, 100),
    };
  }, [structScatter, useDockQ]);

  // ── Chart 2: Humanness vs Predicted ADA Rate ──
  const immunoScatter = useMemo(() => {
    return rows
      .filter((r) => r.Germline_Content !== null && r.Predicted_ADA_Rate !== null)
      .slice(0, 600)
      .sort((a, b) => zOrderRank(a) - zOrderRank(b))
      .map((r) => ({
        x: r.Germline_Content!,
        y: r.Predicted_ADA_Rate!,
        row: r,
      }));
  }, [rows, selectedRow]);

  const immunoDomains = useMemo(() => {
    return {
      x: computeNiceDomain(immunoScatter.map((d) => d.x), 0.08, 0, 100),
      y: computeNiceDomain(immunoScatter.map((d) => d.y), 0.12, 0),
    };
  }, [immunoScatter]);

  // ── Chart 3 (NEW): Global_DRB1_Score vs Predicted_ADA_Rate(%) ──
  const drb1AdaScatter = useMemo(() => {
    return rows
      .filter((r) => r.Global_DRB1_Score !== null && r.Predicted_ADA_Rate !== null)
      .slice(0, 600)
      .sort((a, b) => zOrderRank(a) - zOrderRank(b))
      .map((r) => ({
        x: r.Global_DRB1_Score!,
        y: r.Predicted_ADA_Rate!,
        row: r,
      }));
  }, [rows, selectedRow]);

  const drb1AdaDomains = useMemo(() => {
    return {
      x: computeNiceDomain(drb1AdaScatter.map((d) => d.x), 0.08, 0),
      y: computeNiceDomain(drb1AdaScatter.map((d) => d.y), 0.12, 0),
    };
  }, [drb1AdaScatter]);

  // ── Chart 4 (NEW): Global_DRB1_Score vs Total Germline Identity (%) ──
  const drb1GermlineScatter = useMemo(() => {
    return rows
      .filter((r) => r.Global_DRB1_Score !== null && r.Germline_Content !== null)
      .slice(0, 600)
      .sort((a, b) => zOrderRank(a) - zOrderRank(b))
      .map((r) => ({
        x: r.Global_DRB1_Score!,
        y: r.Germline_Content!,
        row: r,
      }));
  }, [rows, selectedRow]);

  const drb1GermlineDomains = useMemo(() => {
    return {
      x: computeNiceDomain(drb1GermlineScatter.map((d) => d.x), 0.08, 0),
      y: computeNiceDomain(drb1GermlineScatter.map((d) => d.y), 0.1, 0, 100),
    };
  }, [drb1GermlineScatter]);

  // ── Chart 5: Back-Mutation Budget (K) Trade-Off (0002 K=0 Baseline -> K=1..N: Best AF3 CDR RMSD ↓ vs. Mean Germline % ↑) ──
  const allKTradeoffData = useMemo(() => {
    const groups = new Map<number, CandidateRow[]>();
    for (const r of rows) {
      if (r.isBaseline) continue;
      const k = r.Mut_Count;
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(r);
    }

    const variantPoints = [...groups.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([k, list]) => {
        const rmsds = list
          .map((r) => r.AF3_total_CDR_RMSD)
          .filter((v): v is number => v !== null && Number.isFinite(v));
        const germlines = list
          .map((r) => r.Germline_Content)
          .filter((v): v is number => v !== null && Number.isFinite(v));
        const bestRow = [...list]
          .filter((r) => r.AF3_total_CDR_RMSD !== null)
          .sort((a, b) => (a.AF3_total_CDR_RMSD ?? 99) - (b.AF3_total_CDR_RMSD ?? 99))[0];
        return {
          k,
          kLabel: `K=${k}`,
          isBaseline0002: false,
          count: list.length,
          bestRmsd: rmsds.length ? Number(Math.min(...rmsds).toFixed(3)) : null,
          meanGermline: germlines.length
            ? Number((germlines.reduce((a, b) => a + b, 0) / germlines.length).toFixed(1))
            : null,
          bestVariant: bestRow ? `#${formatShortNo(bestRow)}` : '—',
          bestRow: bestRow || null,
        };
      });

    if (
      humanizedRow &&
      (humanizedRow.AF3_total_CDR_RMSD !== null || humanizedRow.Germline_Content !== null)
    ) {
      return [
        {
          k: 0,
          kLabel: '0002',
          isBaseline0002: true,
          count: 1,
          bestRmsd:
            humanizedRow.AF3_total_CDR_RMSD !== null
              ? Number(humanizedRow.AF3_total_CDR_RMSD.toFixed(3))
              : null,
          meanGermline:
            humanizedRow.Germline_Content !== null
              ? Number(humanizedRow.Germline_Content.toFixed(1))
              : null,
          bestVariant: '0002 Humanized',
          bestRow: humanizedRow,
        },
        ...variantPoints,
      ];
    }

    return variantPoints;
  }, [rows, humanizedRow]);

  const kTradeoffData = useMemo(() => {
    if (hiddenKs.length === 0) return allKTradeoffData;
    const filtered = allKTradeoffData.filter((d) => !hiddenKs.includes(d.k));
    return filtered.length > 0 ? filtered : allKTradeoffData;
  }, [allKTradeoffData, hiddenKs]);

  const hasCustomKSelection = useMemo(
    () => hiddenKs.some((k) => allKTradeoffData.some((d) => d.k === k)),
    [hiddenKs, allKTradeoffData]
  );

  const toggleKVisibility = (k: number) => {
    setHiddenKs((prev) => {
      const validHidden = prev.filter((hk) => allKTradeoffData.some((d) => d.k === hk));
      if (validHidden.includes(k)) {
        return validHidden.filter((hk) => hk !== k);
      }
      const remaining = allKTradeoffData.filter((d) => !validHidden.includes(d.k) && d.k !== k);
      if (remaining.length === 0) return validHidden;
      return [...validHidden, k];
    });
  };

  const kRmsdDomain = useMemo(() => {
    const vals: number[] = [];
    kTradeoffData.forEach((d) => {
      if (d.bestRmsd !== null) vals.push(d.bestRmsd);
    });
    if (vals.length === 0) return [0, 1.5] as [number, number];
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const span = Math.max(0.2, max - min);
    return [
      Number(Math.max(0, min - span * 0.14).toFixed(2)),
      Number((max + span * 0.22).toFixed(2)),
    ] as [number, number];
  }, [kTradeoffData]);

  const kGermlineDomain = useMemo(() => {
    const vals = kTradeoffData
      .map((d) => d.meanGermline)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    if (vals.length === 0) return [60, 100] as [number, number];
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const padLow = Math.max(3, (max - min) * 0.65);
    const padHigh = Math.max(1.5, (max - min) * 0.25);
    return [
      Math.max(0, Math.floor(min - padLow)),
      Math.min(100, Math.ceil(max + padHigh)),
    ] as [number, number];
  }, [kTradeoffData]);

  const kSweetSpot = useMemo(() => {
    const valid = kTradeoffData.filter((d) => !d.isBaseline0002 && d.bestRmsd !== null);
    if (valid.length === 0) return null;
    const minRmsd = Math.min(...valid.map((d) => d.bestRmsd!));
    const bestOverall = valid.find((d) => d.bestRmsd === minRmsd)!;
    // Elbow / Sweet-Spot: smallest K within +0.05 Å of the visible minimum RMSD
    const elbow = valid.find((d) => d.bestRmsd! <= minRmsd + 0.05) || bestOverall;
    const maxK = valid[valid.length - 1];
    const baseRmsd =
      humanizedRow?.AF3_total_CDR_RMSD !== null && humanizedRow?.AF3_total_CDR_RMSD !== undefined
        ? humanizedRow.AF3_total_CDR_RMSD
        : null;
    const improvementPct =
      baseRmsd && baseRmsd > 0 && elbow.bestRmsd !== null
        ? Math.round(((baseRmsd - elbow.bestRmsd) / baseRmsd) * 100)
        : null;
    return { bestOverall, elbow, maxK, baseRmsd, improvementPct };
  }, [kTradeoffData, humanizedRow]);

  // ── Chart 6: 6-Axis Multi-Objective Radar (with Raw Values in Tooltip) ──
  const defaultRadarKeys = useMemo(() => {
    const picked: string[] = [];
    if (humanizedRow) picked.push(chartRowKey(humanizedRow));
    const variants = [...rows.filter((r) => !r.isBaseline)]
      .sort((a, b) => (a.AF3_total_CDR_RMSD ?? 99) - (b.AF3_total_CDR_RMSD ?? 99))
      .slice(0, 3);
    variants.forEach((v) => picked.push(chartRowKey(v)));
    return picked;
  }, [rows, humanizedRow]);

  const rawRadarKeys = controlledRadarKeys !== undefined ? controlledRadarKeys : internalRadarKeys;

  const activeRadarKeys = useMemo(() => {
    const allKeySet = new Set(rows.map(chartRowKey));
    if (!rawRadarKeys || rawRadarKeys.length === 0) return defaultRadarKeys;
    const valid = rawRadarKeys.filter((k) => allKeySet.has(k));
    return valid.length > 0 ? valid : defaultRadarKeys;
  }, [rawRadarKeys, defaultRadarKeys, rows]);

  const updateRadarKeys = (next: string[]) => {
    if (onChangeRadarKeys) onChangeRadarKeys(next);
    else setInternalRadarKeys(next);
  };

  const radarCandidates = useMemo(() => {
    const byKey = new Map(rows.map((r) => [chartRowKey(r), r]));
    return activeRadarKeys
      .map((k) => byKey.get(k))
      .filter((r): r is CandidateRow => Boolean(r));
  }, [activeRadarKeys, rows]);

  const radarChipPool = useMemo(() => {
    const seen = new Set<string>();
    const pool: CandidateRow[] = [];
    const push = (r: CandidateRow) => {
      const k = chartRowKey(r);
      if (!seen.has(k)) {
        seen.add(k);
        pool.push(r);
      }
    };
    radarCandidates.forEach(push);
    if (humanizedRow) push(humanizedRow);
    const topVars = [...rows.filter((r) => !r.isBaseline)].sort(
      (a, b) => (a.AF3_total_CDR_RMSD ?? 99) - (b.AF3_total_CDR_RMSD ?? 99)
    );
    for (const v of topVars) {
      if (pool.length >= 9) break;
      push(v);
    }
    return pool;
  }, [radarCandidates, rows, humanizedRow]);

  const radarData = useMemo(() => {
    if (radarCandidates.length === 0) return [];
    const nonNull = (fn: (r: CandidateRow) => number | null) =>
      rows.map(fn).filter((v): v is number => v !== null && Number.isFinite(v));

    const rmsds = nonNull((r) => r.AF3_total_CDR_RMSD);
    const maxRmsd = Math.max(1.5, ...(rmsds.length ? rmsds : [1.5]));
    const ppls = nonNull((r) => r.ProGen2_Perplexity);
    const minPpl = Math.min(2.5, ...(ppls.length ? ppls : [2.5]));
    const maxPpl = Math.max(5.5, ...(ppls.length ? ppls : [5.5]));
    const adas = nonNull((r) => r.Predicted_ADA_Rate);
    const maxAda = Math.max(20, ...(adas.length ? adas : [20]));

    const clamp = (v: number) => Math.max(0, Math.min(100, Math.round(v)));

    const axes: Array<{
      metric: string;
      compute: (r: CandidateRow) => number;
      rawText: (r: CandidateRow) => string;
    }> = [
      {
        metric: 'CDR Fidelity',
        compute: (r) =>
          r.AF3_total_CDR_RMSD !== null
            ? clamp((1 - r.AF3_total_CDR_RMSD / (maxRmsd * 1.15)) * 100)
            : 50,
        rawText: (r) =>
          r.AF3_total_CDR_RMSD !== null ? `${r.AF3_total_CDR_RMSD.toFixed(3)} Å` : '—',
      },
      useDockQ
        ? {
            metric: 'Interface DockQ',
            compute: (r) => (r.AF3_DockQ !== null ? clamp(r.AF3_DockQ * 100) : 50),
            rawText: (r) => (r.AF3_DockQ !== null ? r.AF3_DockQ.toFixed(3) : '—'),
          }
        : {
            metric: 'Fold pTM',
            compute: (r) => (r.AF3_pTM !== null ? clamp(r.AF3_pTM * 100) : 50),
            rawText: (r) => (r.AF3_pTM !== null ? r.AF3_pTM.toFixed(3) : '—'),
          },
      {
        metric: 'AF3 pLDDT',
        compute: (r) => (r.AF3_pLDDT !== null ? clamp(r.AF3_pLDDT) : 50),
        rawText: (r) => (r.AF3_pLDDT !== null ? r.AF3_pLDDT.toFixed(2) : '—'),
      },
      {
        metric: 'Germline Id',
        compute: (r) => (r.Germline_Content !== null ? clamp(r.Germline_Content) : 50),
        rawText: (r) => (r.Germline_Content !== null ? `${r.Germline_Content.toFixed(1)}%` : '—'),
      },
      {
        metric: 'Low ADA Risk',
        compute: (r) =>
          r.Predicted_ADA_Rate !== null
            ? clamp((1 - r.Predicted_ADA_Rate / (maxAda * 1.15)) * 100)
            : 50,
        rawText: (r) =>
          r.Predicted_ADA_Rate !== null ? `${r.Predicted_ADA_Rate.toFixed(2)}%` : '—',
      },
      {
        metric: 'Naturalness',
        compute: (r) =>
          r.ProGen2_Perplexity !== null && maxPpl > minPpl
            ? clamp((1 - (r.ProGen2_Perplexity - minPpl) / (maxPpl - minPpl + 0.5)) * 100)
            : 50,
        rawText: (r) =>
          r.ProGen2_Perplexity !== null ? `PPL ${r.ProGen2_Perplexity.toFixed(2)}` : '—',
      },
    ];

    return axes.map((axis) => {
      const point: Record<string, string | number> = { metric: axis.metric };
      radarCandidates.forEach((c) => {
        const key = chartRowKey(c);
        point[key] = axis.compute(c);
        point[`__raw_${key}`] = axis.rawText(c);
      });
      return point;
    });
  }, [radarCandidates, rows, useDockQ]);

  const toggleRadarCandidate = (r: CandidateRow) => {
    if (onToggleRadar) {
      onToggleRadar(r);
      return;
    }
    const key = chartRowKey(r);
    const curr = activeRadarKeys;
    if (curr.includes(key)) {
      if (curr.length <= 1) return;
      updateRadarKeys(curr.filter((k) => k !== key));
    } else if (curr.length >= 5) {
      updateRadarKeys([...curr.slice(1), key]);
    } else {
      updateRadarKeys([...curr, key]);
    }
  };

  // ── Chart 7: Stage 3 CDR Sub-Loop Structural Fidelity Heatmap ──
  const heatmapEligible = useMemo(() => {
    return rows.filter(
      (r) =>
        r.AF3_VH_CDR1_RMSD !== null ||
        r.AF3_VH_CDR3_RMSD !== null ||
        r.AF3_VL_CDR3_RMSD !== null ||
        r.AF3_total_CDR_RMSD !== null
    );
  }, [rows]);

  const heatmapBaselines = useMemo(() => {
    return heatmapEligible.filter((r) => r.isBaseline);
  }, [heatmapEligible]);

  const heatmapVariants = useMemo(() => {
    const variants = heatmapEligible.filter((r) => !r.isBaseline);
    if (heatmapScope === 'all') return variants;
    const limit = heatmapScope === 'top25' ? 25 : 12;
    return [...variants]
      .sort((a, b) => (a.AF3_total_CDR_RMSD ?? 99) - (b.AF3_total_CDR_RMSD ?? 99))
      .slice(0, limit);
  }, [heatmapEligible, heatmapScope]);

  const hasHeatmapRows = heatmapBaselines.length > 0 || heatmapVariants.length > 0;

  const heatmapCdrColumns = isVhh
    ? [
        { label: 'CDR1', token: CDR_COLOR_MAP.VH_CDR1 },
        { label: 'CDR2', token: CDR_COLOR_MAP.VH_CDR2 },
        { label: 'CDR3', token: CDR_COLOR_MAP.VH_CDR3 },
      ]
    : [
        { label: 'VH-CDR1', token: CDR_COLOR_MAP.VH_CDR1 },
        { label: 'VH-CDR2', token: CDR_COLOR_MAP.VH_CDR2 },
        { label: 'VH-CDR3', token: CDR_COLOR_MAP.VH_CDR3 },
        { label: 'VL-CDR1', token: CDR_COLOR_MAP.VL_CDR1 },
        { label: 'VL-CDR2', token: CDR_COLOR_MAP.VL_CDR2 },
        { label: 'VL-CDR3', token: CDR_COLOR_MAP.VL_CDR3 },
      ];

  const renderScatterTooltip = (
    payload: ReadonlyArray<{ payload?: { row?: CandidateRow } }> | undefined
  ) => {
    if (!payload?.length || !payload[0].payload?.row) return null;
    const r = payload[0].payload.row;
    return (
      <div className="bg-white/95 backdrop-blur-md border border-slate-300 shadow-lg rounded-xl p-3 text-xs font-mono space-y-1.5 max-w-[270px]">
        <div className="flex items-center justify-between gap-2">
          <span className="font-bold text-slate-950 truncate">{shortVariantLabel(r)}</span>
          <span className="text-[10px] text-slate-500">K={r.Mut_Count}</span>
        </div>
        <div className="text-[10px] text-slate-500 break-all leading-snug">{r.Name}</div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 pt-1.5 border-t border-slate-100 tabular-nums text-[11px]">
          <span>
            AF3 RMSD:{' '}
            <strong className="text-blue-700">
              {r.AF3_total_CDR_RMSD !== null ? `${r.AF3_total_CDR_RMSD.toFixed(3)} Å` : '—'}
            </strong>
          </span>
          {useDockQ ? (
            <span>
              AF3 DockQ:{' '}
              <strong className="text-emerald-700">
                {r.AF3_DockQ !== null ? r.AF3_DockQ.toFixed(3) : '—'}
              </strong>
            </span>
          ) : (
            <span>
              AF3 pLDDT:{' '}
              <strong className="text-emerald-700">
                {r.AF3_pLDDT !== null ? r.AF3_pLDDT.toFixed(2) : '—'}
              </strong>
            </span>
          )}
          <span>
            Germline:{' '}
            <strong className="text-slate-900">
              {r.Germline_Content !== null ? `${r.Germline_Content.toFixed(1)}%` : '—'}
            </strong>
          </span>
          <span>
            ADA Rate:{' '}
            <strong className="text-slate-900">
              {r.Predicted_ADA_Rate !== null ? `${r.Predicted_ADA_Rate.toFixed(2)}%` : '—'}
            </strong>
          </span>
          <span>
            DRB1 Score:{' '}
            <strong className="text-slate-900">
              {r.Global_DRB1_Score !== null ? r.Global_DRB1_Score.toFixed(0) : '—'}
            </strong>
          </span>
          <span>
            ProGen2:{' '}
            <strong className="text-slate-900">
              {r.ProGen2_Perplexity !== null ? r.ProGen2_Perplexity.toFixed(2) : '—'}
            </strong>
          </span>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Cross-Module Chart Calibration & Filter Synchronization Bar */}
      {(hasActiveFilters || (activeKFilter && activeKFilter !== 'ALL')) && onToggleChartsScope && (
        <div className="px-4 py-2.5 rounded-xl bg-blue-50/80 border border-blue-200/90 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-slate-800">
            <Filter className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span className="font-semibold">Chart Scope Sync:</span>
            <div className="inline-flex p-0.5 bg-white rounded-lg border border-blue-200 text-[11px] font-mono">
              <button
                type="button"
                onClick={() => onToggleChartsScope(false)}
                className={`px-2.5 py-0.5 rounded-md font-semibold cursor-pointer transition-colors ${
                  !chartsUseFiltered
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 hover:text-slate-950'
                }`}
              >
                All Retained ({totalRetainedCount ?? rows.length})
              </button>
              <button
                type="button"
                onClick={() => onToggleChartsScope(true)}
                className={`px-2.5 py-0.5 rounded-md font-semibold cursor-pointer transition-colors ${
                  chartsUseFiltered
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 hover:text-slate-950'
                }`}
              >
                Filtered Cohort ({filteredCount ?? rows.length})
              </button>
            </div>
            <InfoTooltip
              title="图表与候选表联动范围 (Chart Scope Sync)"
              meaning="当下方候选表启用了阈值筛选（如 Wet-Lab Preset、K 值或 RMSD 上限）时，可在此一键切换上方 7 张图表展示「全部保留分子」或「仅当前筛选子集」，实现图表与数据表的完全联动。"
            />
          </div>

          {activeKFilter && activeKFilter !== 'ALL' && onClearKFilter && (
            <button
              type="button"
              onClick={onClearKFilter}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white border border-blue-300 text-blue-800 font-mono text-[11px] font-semibold hover:bg-blue-100 cursor-pointer"
            >
              Table Filter: {activeKFilter === 'BASELINE' ? 'Baselines Only' : `K = ${activeKFilter}`}
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      )}

      {/* Row 1: Structural Fidelity & Humanness vs ADA */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* Chart 1: Structural Fidelity */}
        <div className="tech-card rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-slate-950">
                {useDockQ
                  ? 'Structural Fidelity: AF3 CDR RMSD vs. AF3 DockQ'
                  : 'VHH Structural Fidelity: AF3 CDR RMSD vs. AF3 pLDDT'}
              </h3>
              <InfoTooltip
                title={
                  useDockQ
                    ? '结构保真度帕累托前沿 (AF3 CDR RMSD vs. AF3 DockQ)'
                    : 'VHH 单域结构保真度前沿 (AF3 CDR RMSD vs. AF3 pLDDT)'
                }
                meaning={
                  useDockQ
                    ? '横轴 AF3 CDR RMSD (Å) 为 AlphaFold3 精修预测结构相对 0001 母本的 CDR 全原子均方根偏差（越低越保真）；纵轴 AF3 Interface DockQ 为 VH/VL 双链界面配对质量分（0–1，越高越贴合母本界面夹角）。'
                    : '横轴 AF3 CDR RMSD (Å) 为 AlphaFold3 精修预测结构相对 0001 母本的 CDR 全原子偏差（越低越保真）；纵轴 AF3 Confidence pLDDT 为局部残基置信度均值（0–100，越高越稳健）。'
                }
                method="琥珀色虚线标记 0002 初始人源化基线；左上象限代表最优结构区。点击“Zoom Variants”可隐藏 0001 原点放大变体分布；点击任意散点可打开序列详情与 3D 侧链。"
                formula={
                  useDockQ
                    ? 'CSV 列映射：AF3_total_CDR_RMSD (Å) vs. AF3_DockQ'
                    : 'CSV 列映射：AF3_total_CDR_RMSD (Å) vs. AF3_pLDDT'
                }
                recommended={
                  useDockQ
                    ? '优先选择位于 0002 左上方（AF3 CDR RMSD ≤ 0.80 Å 且 AF3 DockQ ≥ 0.90）的候选分子。'
                    : '优先选择位于 0002 左上方（AF3 CDR RMSD ≤ 1.00 Å 且 AF3 pLDDT ≥ 92）的候选分子。'
                }
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setZoomVariantsOnly((v) => !v)}
                className={`px-2 py-0.5 rounded-md border text-[10px] font-mono font-semibold cursor-pointer transition-colors ${
                  zoomVariantsOnly
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-slate-50 border-slate-200 text-slate-700 hover:border-blue-300'
                }`}
                title="Hide 0001 Parental (RMSD=0) to zoom closely into the candidate variant distribution"
              >
                {zoomVariantsOnly ? 'Variants Zoom' : 'Zoom Variants'}
              </button>
              <LegendDots showActive={Boolean(selectedRow)} />
            </div>
          </div>

          <div className="h-[270px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <ScatterChart margin={{ top: 12, right: 20, bottom: 26, left: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis
                  type="number"
                  dataKey="x"
                  name="AF3 CDR RMSD"
                  domain={structDomains.x}
                  tickCount={6}
                  tickFormatter={(v) => Number(v).toFixed(2)}
                  tick={{ fontSize: 11, fill: '#475569', fontFamily: 'JetBrains Mono' }}
                  label={{
                    value: 'AF3 CDR RMSD (Å) · ↓ Better',
                    position: 'insideBottom',
                    offset: -16,
                    fontSize: 11,
                    fill: '#475569',
                  }}
                />
                <YAxis
                  type="number"
                  dataKey="y"
                  width={56}
                  name={useDockQ ? 'AF3 Interface DockQ' : 'AF3 Confidence pLDDT'}
                  domain={structDomains.y}
                  tickCount={5}
                  tickFormatter={(v) => (useDockQ ? Number(v).toFixed(3) : Number(v).toFixed(1))}
                  tick={{ fontSize: 11, fill: '#475569', fontFamily: 'JetBrains Mono' }}
                  label={{
                    value: useDockQ ? 'AF3 Interface DockQ · ↑ Better' : 'AF3 Confidence pLDDT · ↑ Better',
                    angle: -90,
                    position: 'insideLeft',
                    dx: -6,
                    style: { textAnchor: 'middle' },
                    fontSize: 10.5,
                    fill: '#475569',
                  }}
                />
                {humanizedRow?.AF3_total_CDR_RMSD !== null &&
                  humanizedRow?.AF3_total_CDR_RMSD !== undefined && (
                    <ReferenceLine
                      x={humanizedRow.AF3_total_CDR_RMSD}
                      stroke="#D97706"
                      strokeDasharray="4 4"
                      strokeOpacity={0.65}
                    />
                  )}
                {humanizedRow &&
                  (useDockQ ? humanizedRow.AF3_DockQ : humanizedRow.AF3_pLDDT) !== null && (
                    <ReferenceLine
                      y={(useDockQ ? humanizedRow.AF3_DockQ : humanizedRow.AF3_pLDDT)!}
                      stroke="#D97706"
                      strokeDasharray="4 4"
                      strokeOpacity={0.65}
                    />
                  )}
                <Tooltip
                  cursor={{ strokeDasharray: '3 3', stroke: '#94A3B8' }}
                  content={({ active, payload }) => (active ? renderScatterTooltip(payload as any) : null)}
                />
                <Scatter
                  data={structScatter}
                  onClick={(node: any) => {
                    if (node?.row) onSelectRow(node.row);
                  }}
                  className="cursor-pointer"
                >
                  {structScatter.map((entry, idx) => (
                    <Cell
                      key={idx}
                      fill={dotColor(entry.row)}
                      fillOpacity={0.88}
                      stroke="#FFFFFF"
                      strokeWidth={1.3}
                      r={dotRadius(entry.row)}
                    />
                  ))}
                </Scatter>
              </ScatterChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-1 flex items-center justify-between text-[11px] font-mono text-slate-500">
            <span>Dashed amber = 0002 Humanized baseline</span>
            <span className="text-emerald-700 font-semibold">Optimal: Top-Left ↖</span>
          </div>
        </div>

        {/* Chart 2: Humanness vs Predicted ADA Rate */}
        <div className="tech-card rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-slate-950">
                Humanness vs. Predicted ADA Rate
              </h3>
              <InfoTooltip
                title="人源化度 vs 临床预测抗药抗体发生率"
                meaning="横轴 Total Germline Identity (%) 为 BioPhi OASIS 评估的序列与人类天然种系基因同源百分比（越高越接近人源抗体）；纵轴 Predicted ADA Rate (%) 为拟合预测的临床抗药抗体阳性率（越低越安全）。"
                method="玫红虚线标注 0001 母本种系水平，琥珀虚线标注 0002 初始人源化 ADA 基线；右下象限兼得高人源化与低免疫原性。点击任意散点可直接查看该分子明细。"
                formula="CSV 列映射：Germline Content (%) vs. Predicted_ADA_Rate(%)"
                recommended="筛选位于右下象限的候选：人源化度显著高于 0001 母本，且预测 ADA 率保持低位（通常 ≤ 12%）。"
              />
            </div>
            <LegendDots showActive={Boolean(selectedRow)} />
          </div>

          <div className="h-[270px] w-full">
            {hasAda && immunoScatter.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart margin={{ top: 12, right: 20, bottom: 26, left: 16 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis
                    type="number"
                    dataKey="x"
                    name="Total Germline Identity (%)"
                    domain={immunoDomains.x}
                    tickCount={6}
                    tickFormatter={(v) => Number(v).toFixed(1)}
                    tick={{ fontSize: 11, fill: '#475569', fontFamily: 'JetBrains Mono' }}
                    label={{
                      value: 'Total Germline Identity (%) · ↑ Better',
                      position: 'insideBottom',
                      offset: -16,
                      fontSize: 11,
                      fill: '#475569',
                    }}
                  />
                  <YAxis
                    type="number"
                    dataKey="y"
                    width={56}
                    name="Predicted ADA Rate (%)"
                    domain={immunoDomains.y}
                    tickCount={5}
                    tickFormatter={(v) => Number(v).toFixed(1)}
                    tick={{ fontSize: 11, fill: '#475569', fontFamily: 'JetBrains Mono' }}
                    label={{
                      value: 'Predicted ADA Rate (%) · ↓ Better',
                      angle: -90,
                      position: 'insideLeft',
                      dx: -6,
                      style: { textAnchor: 'middle' },
                      fontSize: 10.5,
                      fill: '#475569',
                    }}
                  />
                  {parentalRow?.Germline_Content !== null &&
                    parentalRow?.Germline_Content !== undefined && (
                      <ReferenceLine
                        x={parentalRow.Germline_Content}
                        stroke="#E11D48"
                        strokeDasharray="3 4"
                        strokeOpacity={0.5}
                      />
                    )}
                  {humanizedRow?.Predicted_ADA_Rate !== null &&
                    humanizedRow?.Predicted_ADA_Rate !== undefined && (
                      <ReferenceLine
                        y={humanizedRow.Predicted_ADA_Rate}
                        stroke="#D97706"
                        strokeDasharray="4 4"
                        strokeOpacity={0.65}
                      />
                    )}
                  <Tooltip
                    cursor={{ strokeDasharray: '3 3', stroke: '#94A3B8' }}
                    content={({ active, payload }) => (active ? renderScatterTooltip(payload as any) : null)}
                  />
                  <Scatter
                    data={immunoScatter}
                    onClick={(node: any) => {
                      if (node?.row) onSelectRow(node.row);
                    }}
                    className="cursor-pointer"
                  >
                    {immunoScatter.map((entry, idx) => (
                      <Cell
                        key={idx}
                        fill={dotColor(entry.row)}
                        fillOpacity={0.88}
                        stroke="#FFFFFF"
                        strokeWidth={1.3}
                        r={dotRadius(entry.row)}
                      />
                    ))}
                  </Scatter>
                </ScatterChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs font-mono text-slate-500">
                Predicted ADA Rate or Germline Identity columns not present.
              </div>
            )}
          </div>
          <div className="mt-1 flex items-center justify-between text-[11px] font-mono text-slate-500">
            <span>Dashed rose = 0001 Germline · amber = 0002 ADA</span>
            <span className="text-emerald-700 font-semibold">Optimal: Bottom-Right ↘</span>
          </div>
        </div>
      </div>

      {/* Row 2: HLA-DRB1 Immunogenicity Diagnostics */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* Chart 3: HLA-DRB1 Epitope Burden vs Predicted ADA Rate */}
        <div className="tech-card rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-slate-950">
                HLA-DRB1 Epitope Burden vs. Predicted ADA Rate
              </h3>
              <InfoTooltip
                title="HLA-DRB1 T 细胞表位负荷 vs 临床预测 ADA 率"
                meaning="横轴 Global HLA-DRB1 Score 为 NetMHCIIpan 扫描人类高频 HLA-DRB1 等位基因所得的强结合 MHC-II T 细胞表位总负荷（越低越不易引发免疫应答）；纵轴 Predicted ADA Rate (%) 为预测临床抗药抗体发生率（越低越安全）。"
                method="用于验证 DRB1 表位削减与临床 ADA 风险下降的一致性；左下象限同时具备低 T 细胞表位负荷与低 ADA 风险。点击任意散点可查看明细。"
                formula="CSV 列映射：Global_DRB1_Score vs. Predicted_ADA_Rate(%)"
                recommended="优先关注位于 0002 基线左下方、远离右上高免疫原性聚集区的候选分子。"
              />
            </div>
            <LegendDots showActive={Boolean(selectedRow)} />
          </div>

          <div className="h-[265px] w-full">
            {hasDrb1 && drb1AdaScatter.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart margin={{ top: 12, right: 20, bottom: 26, left: 16 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis
                    type="number"
                    dataKey="x"
                    name="Global HLA-DRB1 Score"
                    domain={drb1AdaDomains.x}
                    tickCount={6}
                    tickFormatter={(v) => Number(v).toFixed(0)}
                    tick={{ fontSize: 11, fill: '#475569', fontFamily: 'JetBrains Mono' }}
                    label={{
                      value: 'Global HLA-DRB1 Score · ↓ Better',
                      position: 'insideBottom',
                      offset: -16,
                      fontSize: 11,
                      fill: '#475569',
                    }}
                  />
                  <YAxis
                    type="number"
                    dataKey="y"
                    width={56}
                    name="Predicted ADA Rate (%)"
                    domain={drb1AdaDomains.y}
                    tickCount={5}
                    tickFormatter={(v) => Number(v).toFixed(1)}
                    tick={{ fontSize: 11, fill: '#475569', fontFamily: 'JetBrains Mono' }}
                    label={{
                      value: 'Predicted ADA Rate (%) · ↓ Better',
                      angle: -90,
                      position: 'insideLeft',
                      dx: -6,
                      style: { textAnchor: 'middle' },
                      fontSize: 10.5,
                      fill: '#475569',
                    }}
                  />
                  {humanizedRow?.Global_DRB1_Score !== null &&
                    humanizedRow?.Global_DRB1_Score !== undefined && (
                      <ReferenceLine
                        x={humanizedRow.Global_DRB1_Score}
                        stroke="#D97706"
                        strokeDasharray="4 4"
                        strokeOpacity={0.65}
                      />
                    )}
                  {humanizedRow?.Predicted_ADA_Rate !== null &&
                    humanizedRow?.Predicted_ADA_Rate !== undefined && (
                      <ReferenceLine
                        y={humanizedRow.Predicted_ADA_Rate}
                        stroke="#D97706"
                        strokeDasharray="4 4"
                        strokeOpacity={0.65}
                      />
                    )}
                  <Tooltip
                    cursor={{ strokeDasharray: '3 3', stroke: '#94A3B8' }}
                    content={({ active, payload }) => (active ? renderScatterTooltip(payload as any) : null)}
                  />
                  <Scatter
                    data={drb1AdaScatter}
                    onClick={(node: any) => {
                      if (node?.row) onSelectRow(node.row);
                    }}
                    className="cursor-pointer"
                  >
                    {drb1AdaScatter.map((entry, idx) => (
                      <Cell
                        key={idx}
                        fill={dotColor(entry.row)}
                        fillOpacity={0.88}
                        stroke="#FFFFFF"
                        strokeWidth={1.3}
                        r={dotRadius(entry.row)}
                      />
                    ))}
                  </Scatter>
                </ScatterChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs font-mono text-slate-500">
                Global HLA-DRB1 Score or Predicted ADA Rate columns not present.
              </div>
            )}
          </div>
          <div className="mt-1 flex items-center justify-between text-[11px] font-mono text-slate-500">
            <span>Dashed amber = 0002 Humanized baseline</span>
            <span className="text-emerald-700 font-semibold">Optimal: Bottom-Left ↙</span>
          </div>
        </div>

        {/* Chart 4: HLA-DRB1 Epitope Burden vs Germline Identity */}
        <div className="tech-card rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-slate-950">
                HLA-DRB1 Epitope Burden vs. Germline Identity
              </h3>
              <InfoTooltip
                title="HLA-DRB1 T 细胞表位负荷 vs 种系人源化度"
                meaning="横轴 Global HLA-DRB1 Score 为 MHC-II T 细胞表位总负荷（越低越安全）；纵轴 Total Germline Identity (%) 为人类种系同源百分比（越高越接近人源）。"
                method="用于识别“高人源化且未引入新 MHC-II 风险表位”的优质回复突变组合；左上象限为最佳安全区。点击任意散点可查看该分子明细。"
                formula="CSV 列映射：Global_DRB1_Score vs. Germline Content (%)"
                recommended="若个别回复突变造成 DRB1 明显右移，应优先替换为同 RMSD 但位于左上象限（低 DRB1 + 高 Germline）的候选。"
              />
            </div>
            <LegendDots showActive={Boolean(selectedRow)} />
          </div>

          <div className="h-[265px] w-full">
            {hasDrb1 && drb1GermlineScatter.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <ScatterChart margin={{ top: 12, right: 20, bottom: 26, left: 16 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                  <XAxis
                    type="number"
                    dataKey="x"
                    name="Global HLA-DRB1 Score"
                    domain={drb1GermlineDomains.x}
                    tickCount={6}
                    tickFormatter={(v) => Number(v).toFixed(0)}
                    tick={{ fontSize: 11, fill: '#475569', fontFamily: 'JetBrains Mono' }}
                    label={{
                      value: 'Global HLA-DRB1 Score · ↓ Better',
                      position: 'insideBottom',
                      offset: -16,
                      fontSize: 11,
                      fill: '#475569',
                    }}
                  />
                  <YAxis
                    type="number"
                    dataKey="y"
                    width={56}
                    name="Total Germline Identity (%)"
                    domain={drb1GermlineDomains.y}
                    tickCount={5}
                    tickFormatter={(v) => Number(v).toFixed(1)}
                    tick={{ fontSize: 11, fill: '#475569', fontFamily: 'JetBrains Mono' }}
                    label={{
                      value: 'Total Germline Identity (%) · ↑ Better',
                      angle: -90,
                      position: 'insideLeft',
                      dx: -6,
                      style: { textAnchor: 'middle' },
                      fontSize: 10.5,
                      fill: '#475569',
                    }}
                  />
                  {humanizedRow?.Global_DRB1_Score !== null &&
                    humanizedRow?.Global_DRB1_Score !== undefined && (
                      <ReferenceLine
                        x={humanizedRow.Global_DRB1_Score}
                        stroke="#D97706"
                        strokeDasharray="4 4"
                        strokeOpacity={0.65}
                      />
                    )}
                  {parentalRow?.Germline_Content !== null &&
                    parentalRow?.Germline_Content !== undefined && (
                      <ReferenceLine
                        y={parentalRow.Germline_Content}
                        stroke="#E11D48"
                        strokeDasharray="3 4"
                        strokeOpacity={0.5}
                      />
                    )}
                  <Tooltip
                    cursor={{ strokeDasharray: '3 3', stroke: '#94A3B8' }}
                    content={({ active, payload }) => (active ? renderScatterTooltip(payload as any) : null)}
                  />
                  <Scatter
                    data={drb1GermlineScatter}
                    onClick={(node: any) => {
                      if (node?.row) onSelectRow(node.row);
                    }}
                    className="cursor-pointer"
                  >
                    {drb1GermlineScatter.map((entry, idx) => (
                      <Cell
                        key={idx}
                        fill={dotColor(entry.row)}
                        fillOpacity={0.88}
                        stroke="#FFFFFF"
                        strokeWidth={1.3}
                        r={dotRadius(entry.row)}
                      />
                    ))}
                  </Scatter>
                </ScatterChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs font-mono text-slate-500">
                Global_DRB1_Score or Germline_Content not present in this CSV.
              </div>
            )}
          </div>
          <div className="mt-1 flex items-center justify-between text-[11px] font-mono text-slate-500">
            <span>Dashed amber = 0002 DRB1 · rose = 0001 Germline</span>
            <span className="text-emerald-700 font-semibold">Optimal: Top-Left ↖</span>
          </div>
        </div>
      </div>

      {/* Row 3: Back-Mutation Budget (K) Trade-Off + 6-Axis Multi-Objective Radar */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Chart 5: Back-Mutation Budget (K) Trade-Off */}
        <div className="xl:col-span-6 tech-card rounded-2xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-slate-950">
                  Back-Mutation Budget (K) Trade-Off
                </h3>
                <InfoTooltip
                  title="回复突变数量 (K) 性价比拐点分析"
                  meaning="人源化核心权衡：从最左端 0002 初始人源化基线（K=0）出发，每增加一个回复突变（向右 K 增大），CDR 构象通常更贴合母本（绿色折线 AF3 CDR RMSD 下降），但人源化度会逐步降低（浅蓝背景柱 Germline % 变矮）。"
                  method="上方 K 标签可自由勾选/取消任意 K 值进行局部放大对比；绿色竖虚线标出“性价比拐点”；点击柱体、折线点或下方 Filter 按钮可直接按 K 筛选候选表。"
                  formula="CSV 列映射：Mut_Count (K) vs. min(AF3_total_CDR_RMSD) & mean(Germline Content)"
                  recommended="优先选择拐点处的最小 K 值：继续增加 K 几乎不再降低 RMSD，却会持续损失人源化度。"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-mono text-slate-500">
                  {onFilterK ? 'Toggle K · Click bar to filter' : 'Toggle K groups'}
                </span>
                {hasCustomKSelection && (
                  <button
                    type="button"
                    onClick={() => setHiddenKs([])}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono font-semibold text-slate-600 bg-slate-50 border border-slate-200 rounded-md hover:border-blue-300 hover:text-blue-700 cursor-pointer"
                    title="Restore all Back-Mutation K groups"
                  >
                    <RotateCcw className="w-2.5 h-2.5" /> Reset
                  </button>
                )}
              </div>
            </div>

            {/* Interactive K-Value Selector Chips (consistent with Radar chip selector) */}
            {allKTradeoffData.length > 0 && (
              <div className="flex flex-wrap gap-1.5 mb-2.5">
                {allKTradeoffData.map((pt) => {
                  const isActive = kTradeoffData.some((v) => v.k === pt.k);
                  const isSweet = kSweetSpot?.elbow.k === pt.k && !pt.isBaseline0002;
                  const dotHex = pt.isBaseline0002
                    ? '#D97706'
                    : isSweet
                      ? '#059669'
                      : '#2563EB';
                  const isTableFilteredK =
                    !pt.isBaseline0002 && activeKFilter === String(pt.k);
                  return (
                    <button
                      key={pt.k}
                      type="button"
                      onClick={() => toggleKVisibility(pt.k)}
                      style={
                        isActive
                          ? {
                              borderColor: isTableFilteredK ? '#0F172A' : dotHex,
                              backgroundColor: isTableFilteredK ? '#EFF6FF' : `${dotHex}12`,
                              color: '#0F172A',
                            }
                          : undefined
                      }
                      className={`px-2 py-0.5 text-[11px] font-mono font-semibold rounded-md border transition-colors cursor-pointer ${
                        isActive
                          ? isTableFilteredK
                            ? 'ring-2 ring-blue-500/40'
                            : ''
                          : 'bg-slate-50 border-slate-200 text-slate-400 line-through hover:border-slate-300 hover:text-slate-600'
                      }`}
                      title={
                        pt.isBaseline0002
                          ? 'Toggle 0002 Humanized Baseline (K=0)'
                          : `Toggle ${pt.kLabel} (n=${pt.count}, Best RMSD=${pt.bestRmsd?.toFixed(2) ?? '—'} Å)`
                      }
                    >
                      {isActive && (
                        <span
                          className="inline-block w-2 h-2 rounded-full mr-1 align-middle"
                          style={{ backgroundColor: dotHex }}
                        />
                      )}
                      {pt.isBaseline0002 ? '0002 (K=0)' : pt.kLabel}
                      {isSweet && isActive ? ' ★' : ''}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Concise English Takeaway Strip */}
            {kSweetSpot && (
              <div className="mb-2 px-3 py-2 rounded-xl bg-emerald-50/65 border border-emerald-200/80 space-y-1.5">
                <div className="text-[11px] leading-relaxed text-slate-800">
                  <strong className="text-emerald-800">Sweet-Spot {kSweetSpot.elbow.kLabel}:</strong>{' '}
                  {kSweetSpot.baseRmsd !== null &&
                  kSweetSpot.elbow.bestRmsd !== null &&
                  kSweetSpot.improvementPct !== null &&
                  kSweetSpot.improvementPct > 0 ? (
                    <>
                      Cuts best AF3 CDR RMSD from{' '}
                      <span className="font-mono text-amber-700 font-semibold">
                        {kSweetSpot.baseRmsd.toFixed(2)} Å (0002)
                      </span>{' '}
                      to{' '}
                      <strong className="font-mono text-emerald-700">
                        {kSweetSpot.elbow.bestRmsd.toFixed(2)} Å
                      </strong>{' '}
                      (−{kSweetSpot.improvementPct}%)
                    </>
                  ) : (
                    <>
                      Reaches near-optimal AF3 CDR RMSD{' '}
                      <strong className="font-mono text-emerald-700">
                        {kSweetSpot.elbow.bestRmsd?.toFixed(2)} Å
                      </strong>
                    </>
                  )}
                  {kSweetSpot.elbow.meanGermline !== null && (
                    <>
                      {' '}
                      at{' '}
                      <strong className="font-mono text-blue-700">
                        {kSweetSpot.elbow.meanGermline.toFixed(1)}%
                      </strong>{' '}
                      Germline
                    </>
                  )}
                  {kSweetSpot.maxK.k > kSweetSpot.elbow.k && (
                    <>
                      ; higher K (up to <span className="font-mono">{kSweetSpot.maxK.kLabel}</span>) adds minimal gain.
                    </>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onFilterK?.(kSweetSpot.elbow.k)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-600 text-white font-semibold hover:bg-emerald-700 cursor-pointer transition-colors"
                      title="Filter candidate table to Sweet-Spot K"
                    >
                      Filter {kSweetSpot.elbow.kLabel} (n={kSweetSpot.elbow.count})
                    </button>
                    <span className="text-slate-600">
                      Lead: <strong className="text-slate-900">{kSweetSpot.elbow.bestVariant}</strong>
                    </span>
                  </div>
                  {kSweetSpot.bestOverall.k !== kSweetSpot.elbow.k && (
                    <button
                      type="button"
                      onClick={() => onFilterK?.(kSweetSpot.bestOverall.k)}
                      className="text-slate-600 hover:text-blue-700 underline cursor-pointer"
                    >
                      Min RMSD: {kSweetSpot.bestOverall.kLabel} ({kSweetSpot.bestOverall.bestRmsd?.toFixed(2)} Å)
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Clean Non-Overlapping External HTML Legend Strip */}
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] font-mono text-slate-600 px-0.5">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="inline-flex items-center gap-1.5">
                  <span className="inline-flex items-center">
                    <span className="w-3.5 h-0.5 bg-emerald-600 inline-block" />
                    <span className="w-2 h-2 rounded-full bg-emerald-600 -ml-1.5 inline-block" />
                  </span>
                  <span className="text-emerald-800 font-semibold">Best CDR RMSD (Left ↓)</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-3 h-2.5 rounded-[2px] bg-blue-100 border border-blue-400 inline-block" />
                  <span className="text-blue-800 font-semibold">Mean Germline % (Right ↑)</span>
                </span>
              </div>
              <span className="inline-flex items-center gap-1 text-[10.5px] text-amber-700">
                <span className="w-2 h-2 rounded-full bg-amber-500 inline-block" />
                0002 Baseline (K=0)
              </span>
            </div>
          </div>

          <div className="h-[240px] w-full">
            {kTradeoffData.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={kTradeoffData}
                  margin={{ top: 22, right: 16, bottom: 26, left: 14 }}
                  onClick={(state: any) => {
                    const pt = state?.activePayload?.[0]?.payload as
                      | (typeof kTradeoffData)[number]
                      | undefined;
                    if (!pt) return;
                    if (pt.isBaseline0002 && pt.bestRow) {
                      onSelectRow(pt.bestRow);
                    } else if (onFilterK && typeof pt.k === 'number') {
                      onFilterK(pt.k);
                    }
                  }}
                >
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="kLabel"
                    tick={{ fontSize: 11, fill: '#475569', fontFamily: 'JetBrains Mono' }}
                    tickMargin={6}
                    label={{
                      value: 'Back-Mutation Count (K)',
                      position: 'insideBottom',
                      offset: -18,
                      fontSize: 11,
                      fill: '#64748B',
                    }}
                  />
                  <YAxis
                    yAxisId="left"
                    width={62}
                    domain={kRmsdDomain}
                    tickCount={5}
                    tickFormatter={(v) => Number(v).toFixed(2)}
                    tick={{ fontSize: 11, fill: '#047857', fontFamily: 'JetBrains Mono' }}
                    label={{
                      value: 'Best AF3 CDR RMSD (Å) · ↓ Better',
                      angle: -90,
                      position: 'insideLeft',
                      dx: -6,
                      style: { textAnchor: 'middle' },
                      fontSize: 10.5,
                      fill: '#047857',
                    }}
                  />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    width={60}
                    domain={kGermlineDomain}
                    tickCount={5}
                    tickFormatter={(v) => `${Number(v).toFixed(0)}%`}
                    tick={{ fontSize: 11, fill: '#2563EB', fontFamily: 'JetBrains Mono' }}
                    label={{
                      value: 'Mean Germline (%) · ↑ Better',
                      angle: 90,
                      position: 'insideRight',
                      dx: 6,
                      style: { textAnchor: 'middle' },
                      fontSize: 10.5,
                      fill: '#2563EB',
                    }}
                  />
                  {kSweetSpot && (
                    <ReferenceLine
                      yAxisId="left"
                      x={kSweetSpot.elbow.kLabel}
                      stroke="#059669"
                      strokeDasharray="4 3"
                      strokeWidth={1.6}
                      label={{
                        value: `★ Sweet-Spot ${kSweetSpot.elbow.kLabel}`,
                        position: 'top',
                        fill: '#047857',
                        fontSize: 10.5,
                        fontWeight: 700,
                      }}
                    />
                  )}
                  <Tooltip
                    cursor={{ fill: '#F1F5F9', fillOpacity: 0.7 }}
                    content={({ active, payload }) => {
                      if (!active || !payload?.length) return null;
                      const d = payload[0].payload as (typeof kTradeoffData)[number];
                      const delta0002 =
                        !d.isBaseline0002 &&
                        d.bestRmsd !== null &&
                        humanizedRow?.AF3_total_CDR_RMSD !== null &&
                        humanizedRow?.AF3_total_CDR_RMSD !== undefined
                          ? d.bestRmsd - humanizedRow.AF3_total_CDR_RMSD
                          : null;
                      const isSweet = kSweetSpot?.elbow.k === d.k && !d.isBaseline0002;
                      return (
                        <div className="bg-white/95 backdrop-blur-md border border-slate-300 shadow-lg rounded-xl p-3 text-xs font-mono space-y-1.5 min-w-[220px]">
                          <div className="font-bold text-slate-950 flex items-center justify-between gap-3">
                            <span>
                              {d.isBaseline0002
                                ? '0002 Humanized Baseline (K=0)'
                                : `Back-Mutations ${d.kLabel}${isSweet ? ' ★' : ''}`}
                            </span>
                            {!d.isBaseline0002 && (
                              <span className="text-[10px] text-slate-500">n = {d.count}</span>
                            )}
                          </div>
                          <div className="grid grid-cols-1 gap-y-1 pt-1 border-t border-slate-100 tabular-nums text-[11px]">
                            <div className="flex items-center justify-between gap-4">
                              <span className="text-slate-600">Best AF3 CDR RMSD:</span>
                              <strong className="text-emerald-700">
                                {d.bestRmsd !== null ? `${d.bestRmsd.toFixed(3)} Å` : '—'}
                              </strong>
                            </div>
                            {delta0002 !== null && (
                              <div className="flex items-center justify-between gap-4">
                                <span className="text-slate-600">Δ vs 0002 Baseline:</span>
                                <strong className={delta0002 <= 0 ? 'text-emerald-700' : 'text-rose-700'}>
                                  {delta0002 <= 0 ? '' : '+'}
                                  {delta0002.toFixed(3)} Å
                                </strong>
                              </div>
                            )}
                            <div className="flex items-center justify-between gap-4">
                              <span className="text-slate-600">Mean Germline Id:</span>
                              <strong className="text-blue-700">
                                {d.meanGermline !== null ? `${d.meanGermline.toFixed(1)}%` : '—'}
                              </strong>
                            </div>
                            <div className="flex items-center justify-between gap-4">
                              <span className="text-slate-600">Top Lead:</span>
                              <strong className="text-slate-950">{d.bestVariant}</strong>
                            </div>
                          </div>
                        </div>
                      );
                    }}
                  />
                  {/* Background Bars: Humanness (Germline %) on Right Axis */}
                  <Bar
                    yAxisId="right"
                    dataKey="meanGermline"
                    barSize={24}
                    radius={[5, 5, 0, 0]}
                    className="cursor-pointer"
                  >
                    {kTradeoffData.map((entry, idx) => {
                      const isSweet = kSweetSpot?.elbow.k === entry.k && !entry.isBaseline0002;
                      return (
                        <Cell
                          key={idx}
                          fill={
                            entry.isBaseline0002
                              ? '#FEF3C7'
                              : isSweet
                                ? '#BFDBFE'
                                : '#DBEAFE'
                          }
                          stroke={
                            entry.isBaseline0002
                              ? '#F59E0B'
                              : isSweet
                                ? '#2563EB'
                                : '#93C5FD'
                          }
                          strokeWidth={isSweet || entry.isBaseline0002 ? 1.5 : 1}
                        />
                      );
                    })}
                  </Bar>
                  {/* Foreground Curve: Best AF3 CDR RMSD on Left Axis */}
                  <Line
                    yAxisId="left"
                    type="monotone"
                    dataKey="bestRmsd"
                    stroke="#059669"
                    strokeWidth={2.6}
                    connectNulls
                    dot={(props: any) => {
                      const { cx, cy, payload } = props;
                      if (cx == null || cy == null) return <g key={props.key} />;
                      const isBase = payload?.isBaseline0002;
                      const isSweet = kSweetSpot?.elbow.k === payload?.k && !isBase;
                      if (isBase) {
                        return (
                          <circle
                            key={props.key}
                            cx={cx}
                            cy={cy}
                            r={5.5}
                            fill="#D97706"
                            stroke="#FFFFFF"
                            strokeWidth={2}
                            className="cursor-pointer"
                          />
                        );
                      }
                      if (isSweet) {
                        return (
                          <g key={props.key} className="cursor-pointer">
                            <circle cx={cx} cy={cy} r={9} fill="#10B981" fillOpacity={0.2} />
                            <circle
                              cx={cx}
                              cy={cy}
                              r={5.5}
                              fill="#059669"
                              stroke="#FFFFFF"
                              strokeWidth={2}
                            />
                          </g>
                        );
                      }
                      return (
                        <circle
                          key={props.key}
                          cx={cx}
                          cy={cy}
                          r={4}
                          fill="#059669"
                          stroke="#FFFFFF"
                          strokeWidth={1.5}
                          className="cursor-pointer"
                        />
                      );
                    }}
                    activeDot={{ r: 6.5, fill: '#047857', stroke: '#FFFFFF', strokeWidth: 2, cursor: 'pointer' }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex items-center justify-center text-xs font-mono text-slate-500">
                No mutated variants available to group by Mut_Count.
              </div>
            )}
          </div>
        </div>

        {/* Chart 6: 6-Axis Multi-Objective Profile (Radar) */}
        <div className="xl:col-span-6 tech-card rounded-2xl p-5 flex flex-col justify-between">
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-slate-950">
                  6-Axis Multi-Objective Profile (Radar)
                </h3>
                <InfoTooltip
                  title="六维成药性综合雷达图 (6-Axis Multi-Objective Profile)"
                  meaning={
                    useDockQ
                      ? '将 6 项核心指标归一化映射至 0–100（外圈 100 恒为最优）：CDR Fidelity（低 AF3 CDR RMSD）、Interface DockQ（高 VH/VL 界面配对分）、AF3 pLDDT（高结构置信度）、Germline Id（高人源化度）、Low ADA Risk（低临床 ADA 风险）与 Naturalness（低 ProGen2 困惑度）。'
                      : 'VHH 模式下自动将界面轴切换为 Fold pTM（单域全局折叠分），与 CDR Fidelity、AF3 pLDDT、Germline Id、Low ADA Risk 及 Naturalness 组成六维评估（外圈 100 恒为最优）。'
                  }
                  method="上方彩色芯片同时作为交互图例（支持最多 5 株同屏对比，点击芯片或在热图/候选表点 +Radar 即可增减）；鼠标悬停顶点可同时查看真实物理数值与归一化得分。"
                  formula={
                    useDockQ
                      ? 'CSV 映射：AF3_total_CDR_RMSD, AF3_DockQ, AF3_pLDDT, Germline Content, Predicted_ADA_Rate(%), ProGen2_Perplexity'
                      : 'CSV 映射：AF3_total_CDR_RMSD, AF3_pTM, AF3_pLDDT, Germline Content, Predicted_ADA_Rate(%), ProGen2_Perplexity'
                  }
                  recommended="推荐固定 0002 基线（虚线轮廓）并叠加 2–3 个优选变体，直观验证回复突变是否在保持低 ADA/高人源化的同时显著扩展包络面积。"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-mono text-slate-500">Max 5 · Outer = 100</span>
                <button
                  type="button"
                  onClick={() => updateRadarKeys(defaultRadarKeys)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-mono font-semibold text-slate-600 bg-slate-50 border border-slate-200 rounded-md hover:border-blue-300 hover:text-blue-700 cursor-pointer"
                  title="Reset radar cohort to 0002 + Top 3 leads"
                >
                  <RotateCcw className="w-2.5 h-2.5" /> Reset
                </button>
              </div>
            </div>

            {/* Interactive Candidate Legend Chips (eliminates bottom SVG legend overlap) */}
            <div className="flex flex-wrap gap-1.5 mb-2">
              {radarChipPool.map((r) => {
                const key = chartRowKey(r);
                const activeIdx = activeRadarKeys.indexOf(key);
                const isSelected = activeIdx !== -1;
                const color = isSelected
                  ? RADAR_PALETTE[activeIdx % RADAR_PALETTE.length]
                  : undefined;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => toggleRadarCandidate(r)}
                    style={
                      isSelected
                        ? {
                            borderColor: color,
                            backgroundColor: `${color}14`,
                            color: '#0F172A',
                          }
                        : undefined
                    }
                    className={`px-2 py-0.5 text-[11px] font-mono font-semibold rounded-md border transition-colors cursor-pointer ${
                      isSelected
                        ? ''
                        : 'bg-slate-50 border-slate-200 text-slate-600 hover:border-slate-300'
                    }`}
                  >
                    {isSelected && (
                      <span
                        className="inline-block w-2 h-2 rounded-full mr-1 align-middle"
                        style={{ backgroundColor: color }}
                      />
                    )}
                    {shortVariantLabel(r)}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="h-[268px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <RadarChart data={radarData} cx="50%" cy="52%" outerRadius="78%">
                <PolarGrid stroke="#CBD5E1" />
                <PolarAngleAxis
                  dataKey="metric"
                  tick={{ fontSize: 11, fill: '#334155', fontFamily: 'JetBrains Mono' }}
                />
                <PolarRadiusAxis
                  angle={30}
                  domain={[0, 100]}
                  tick={{ fontSize: 9, fill: '#94A3B8' }}
                  tickCount={4}
                />
                {radarCandidates.map((c, idx) => {
                  const key = chartRowKey(c);
                  const label = shortVariantLabel(c);
                  const stroke = RADAR_PALETTE[idx % RADAR_PALETTE.length];
                  return (
                    <Radar
                      key={key}
                      name={label}
                      dataKey={key}
                      stroke={stroke}
                      fill={stroke}
                      fillOpacity={c.isBaseline ? 0.08 : 0.16}
                      strokeWidth={c.isBaseline ? 1.8 : 2.2}
                      strokeDasharray={c.isBaseline ? '4 3' : undefined}
                    />
                  );
                })}
                <Tooltip
                  content={({ active, payload, label }) => {
                    if (!active || !payload?.length) return null;
                    const rowObj = payload[0].payload as Record<string, string | number>;
                    return (
                      <div className="bg-white/95 backdrop-blur-md border border-slate-300 shadow-lg rounded-xl p-3 text-xs font-mono space-y-1.5 min-w-[215px]">
                        <div className="font-bold text-slate-950 border-b border-slate-100 pb-1">
                          {String(label)}
                        </div>
                        {payload.map((entry: any) => {
                          const dataKey = String(entry.dataKey);
                          const rawVal = rowObj[`__raw_${dataKey}`];
                          return (
                            <div
                              key={dataKey}
                              className="flex items-center justify-between gap-3 tabular-nums text-[11px]"
                            >
                              <span className="inline-flex items-center gap-1.5 text-slate-700 truncate">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: entry.color }}
                                />
                                {entry.name}
                              </span>
                              <span className="font-semibold text-slate-950 whitespace-nowrap">
                                {rawVal ?? '—'}{' '}
                                <span className="text-slate-400">({entry.value})</span>
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    );
                  }}
                />
              </RadarChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-1 flex items-center justify-between text-[11px] font-mono text-slate-500">
            <span>Dashed outline = 0002 Baseline · Chips = Active legend</span>
            <span className="text-emerald-700 font-semibold">Larger Envelope = Better</span>
          </div>
        </div>
      </div>

      {/* Row 4: Full-Width CDR Sub-Loop Structural Fidelity Heatmap */}
      <div className="tech-card rounded-2xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-slate-950">
              {isVhh
                ? 'VHH CDR1–3 Sub-Loop Fidelity Heatmap'
                : '6-CDR Sub-Loop Fidelity Heatmap'}
            </h3>
            <InfoTooltip
              title={
                isVhh
                  ? 'VHH CDR1–3 分环构象保真度热图'
                  : 'VH/VL 六大 CDR 分环构象保真度热图'
              }
              meaning="按独立 CDR 环拆分展示 AlphaFold3 精修结构相对 0001 母本的 RMSD（Å，越低越贴合）；支持在 All-Atom（含侧链全原子偏差）与 Cα（主链骨架偏差）两种模式间实时切换。"
              method="列头色标与 3D 结构叠合、序列比对和 Word 报告完全统一；点击候选名称打开序列详情，点击行末雷达/立方体按钮可一键加入雷达对比或打开 3D 原子叠合。"
              formula="CSV 列映射：AF3_total_CDR_RMSD 及 AF3_{VH,VL}_CDR{1,2,3}_RMSD / _CA_RMSD"
              recommended="CDR3 通常是抗原结合决定簇核心环；优先筛选 Total CDR 与 VH-CDR3（或 VHH CDR3）同时处于绿色/青色区间（All-Atom ≤ 0.85 Å）的候选。"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {heatmapEligible.length > 14 && (
              <div className="inline-flex p-0.5 bg-slate-100 rounded-lg border border-slate-200 text-[11px]">
                {(
                  [
                    ['top12', 'Top 12'],
                    ['top25', 'Top 25'],
                    ['all', `All (${heatmapEligible.length})`],
                  ] as const
                ).map(([scope, label]) => (
                  <button
                    key={scope}
                    type="button"
                    onClick={() => setHeatmapScope(scope)}
                    className={`px-2 py-1 font-semibold rounded-md cursor-pointer ${
                      heatmapScope === scope
                        ? 'bg-white text-blue-700 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-950'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            <div className="inline-flex items-center gap-1.5">
              <div className="inline-flex p-0.5 bg-slate-100 rounded-lg border border-slate-200 text-[11px]">
                <button
                  type="button"
                  onClick={() => setHeatmapMode('all_atom')}
                  className={`px-2.5 py-1 font-semibold rounded-md cursor-pointer ${
                    heatmapMode === 'all_atom'
                      ? 'bg-white text-blue-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-950'
                  }`}
                >
                  All-Atom (Å)
                </button>
                <button
                  type="button"
                  onClick={() => setHeatmapMode('ca')}
                  className={`px-2.5 py-1 font-semibold rounded-md cursor-pointer ${
                    heatmapMode === 'ca'
                      ? 'bg-white text-blue-700 shadow-2xs'
                      : 'text-slate-600 hover:text-slate-950'
                  }`}
                >
                  Cα (Å)
                </button>
              </div>
              <InfoTooltip
                title="All-Atom 与 Cα 模式区别"
                meaning="All-Atom (Å) 包含主链与所有重原子侧链构象偏移，直接反映抗原结合面化学基团朝向是否保真；Cα (Å) 仅评估碳骨架主链走向偏移，用于区分“主链漂移”与“仅侧链旋转”。"
              />
            </div>
          </div>
        </div>

        {!hasHeatmapRows ? (
          <div className="py-10 text-center text-xs font-mono text-slate-500">
            Sub-CDR RMSD columns not present in this CSV.
          </div>
        ) : (
          <div className="overflow-auto max-h-[360px] isolate bg-white">
            {(() => {
              const renderHeatmapRow = (
                r: CandidateRow,
                isFrozenBaseline: boolean,
                isLastFrozenBaseline: boolean
              ) => {
                const totalVal =
                  heatmapMode === 'all_atom' ? r.AF3_total_CDR_RMSD : r.AF3_total_CDR_CA_RMSD;
                const subVals =
                  heatmapMode === 'all_atom'
                    ? isVhh
                      ? [r.AF3_VH_CDR1_RMSD, r.AF3_VH_CDR2_RMSD, r.AF3_VH_CDR3_RMSD]
                      : [
                          r.AF3_VH_CDR1_RMSD,
                          r.AF3_VH_CDR2_RMSD,
                          r.AF3_VH_CDR3_RMSD,
                          r.AF3_VL_CDR1_RMSD,
                          r.AF3_VL_CDR2_RMSD,
                          r.AF3_VL_CDR3_RMSD,
                        ]
                    : isVhh
                      ? [r.AF3_VH_CDR1_CA_RMSD, r.AF3_VH_CDR2_CA_RMSD, r.AF3_VH_CDR3_CA_RMSD]
                      : [
                          r.AF3_VH_CDR1_CA_RMSD,
                          r.AF3_VH_CDR2_CA_RMSD,
                          r.AF3_VH_CDR3_CA_RMSD,
                          r.AF3_VL_CDR1_CA_RMSD,
                          r.AF3_VL_CDR2_CA_RMSD,
                          r.AF3_VL_CDR3_CA_RMSD,
                        ];

                const inRadar = activeRadarKeys.includes(chartRowKey(r));
                const isSelected =
                  selectedRow !== null && chartRowKey(selectedRow) === chartRowKey(r);

                // 100% opaque cell backgrounds + border-spacing-0 guarantee zero bleed-through during scroll
                const cellBackdropBg = isSelected
                  ? 'bg-[#EFF6FF]'
                  : isFrozenBaseline
                    ? r.baselineType === 'Parental_Murine'
                      ? 'bg-[#FFF1F2]'
                      : r.baselineType === 'Humanized_Original'
                        ? 'bg-[#FFFBEB]'
                        : 'bg-slate-50'
                    : 'bg-white';

                const frozenBottomEdge = isLastFrozenBaseline
                  ? 'pb-1.5 border-b-2 border-slate-300'
                  : isFrozenBaseline
                    ? 'border-b border-white'
                    : '';

                return (
                  <tr key={chartRowKey(r)} className="font-normal">
                    <td className={`px-2 py-1 text-left ${cellBackdropBg} ${frozenBottomEdge}`}>
                      <button
                        type="button"
                        onClick={() => onSelectRow(r)}
                        className={`inline-flex items-center gap-1 text-left font-semibold hover:text-blue-700 cursor-pointer whitespace-nowrap ${
                          isSelected
                            ? 'text-blue-700 underline underline-offset-2'
                            : r.baselineType === 'Parental_Murine'
                              ? 'text-rose-700'
                              : r.baselineType === 'Humanized_Original'
                                ? 'text-amber-700'
                                : 'text-slate-900'
                        }`}
                        title={
                          isFrozenBaseline
                            ? `${r.Name} (Pinned reference baseline)`
                            : r.Name
                        }
                      >
                        {isFrozenBaseline && (
                          <Pin className="w-2.5 h-2.5 shrink-0 opacity-75" />
                        )}
                        <span>{shortVariantLabel(r)}</span>
                      </button>
                    </td>
                    <td className={`p-0.5 ${cellBackdropBg} ${frozenBottomEdge}`}>
                      <div
                        className={`text-center px-2 py-1.5 rounded-md border font-bold ${heatCellClass(
                          totalVal,
                          heatmapMode === 'ca'
                        )}`}
                      >
                        {totalVal !== null ? totalVal.toFixed(2) : '—'}
                      </div>
                    </td>
                    {subVals.map((v, i) => (
                      <td key={i} className={`p-0.5 ${cellBackdropBg} ${frozenBottomEdge}`}>
                        <div
                          className={`text-center px-2 py-1.5 rounded-md border font-semibold ${heatCellClass(
                            v,
                            heatmapMode === 'ca'
                          )}`}
                        >
                          {v !== null ? v.toFixed(2) : '—'}
                        </div>
                      </td>
                    ))}
                    <td
                      className={`text-center px-1.5 py-1 whitespace-nowrap ${cellBackdropBg} ${frozenBottomEdge}`}
                    >
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => toggleRadarCandidate(r)}
                          className={`inline-flex items-center justify-center px-1.5 py-1 rounded-md border text-[10px] font-semibold cursor-pointer ${
                            inRadar
                              ? 'bg-blue-600 border-blue-600 text-white'
                              : 'bg-white border-slate-200 text-slate-600 hover:border-blue-400 hover:text-blue-700'
                          }`}
                          title={inRadar ? 'Remove from 6-Axis Radar' : 'Add to 6-Axis Radar'}
                        >
                          <RadarIcon className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpen3D(r)}
                          className="inline-flex items-center justify-center p-1 rounded-md border border-slate-200 bg-white text-slate-700 hover:border-blue-400 hover:text-blue-700 cursor-pointer"
                          title="Inspect 3D Superposition vs 0001 Parental"
                        >
                          <Box className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              };

              return (
                <table className="w-full border-separate border-spacing-0 text-xs font-mono tabular-nums">
                  <thead className="sticky top-0 z-30 bg-white shadow-[0_4px_10px_-3px_rgba(15,23,42,0.18)]">
                    <tr className="text-[11px] text-slate-600 bg-white">
                      <th className="text-left font-sans font-semibold px-2 py-2 bg-white border-b border-slate-200">
                        Candidate
                      </th>
                      <th className="text-center px-1.5 py-2 bg-white border-b border-slate-200">
                        <span className="inline-block px-2 py-0.5 rounded border border-slate-300 bg-slate-100 text-slate-800 font-bold text-[10px]">
                          {heatmapMode === 'all_atom' ? 'Total CDR' : 'Total CDR Cα'}
                        </span>
                      </th>
                      {heatmapCdrColumns.map((col) => (
                        <th
                          key={col.label}
                          className="text-center px-1.5 py-2 bg-white border-b border-slate-200"
                        >
                          <span
                            style={{
                              backgroundColor: col.token.bgHex,
                              color: col.token.textHex,
                              borderColor: col.token.borderHex,
                            }}
                            className="inline-block px-2 py-0.5 rounded border font-bold text-[10px]"
                          >
                            {col.label}
                          </span>
                        </th>
                      ))}
                      <th className="text-center px-1.5 py-2 font-sans font-semibold bg-white border-b border-slate-200">
                        Actions
                      </th>
                    </tr>

                    {/* Frozen 0001 Parental & 0002 Humanized Baseline Rows */}
                    {heatmapBaselines.map((r, idx) =>
                      renderHeatmapRow(r, true, idx === heatmapBaselines.length - 1)
                    )}
                  </thead>
                  <tbody className="relative z-0">
                    {heatmapVariants.map((r) => renderHeatmapRow(r, false, false))}
                  </tbody>
                </table>
              );
            })()}
          </div>
        )}

        <div className="mt-3 pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
          <span>
            Scale (AF3 {heatmapMode === 'all_atom' ? 'All-Atom' : 'Cα'} RMSD · ↓ Better):
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900">
              ≤{heatmapMode === 'all_atom' ? '0.45' : '0.25'} Å
            </span>
            <span className="px-1.5 py-0.5 rounded bg-cyan-100 text-cyan-900">
              ≤{heatmapMode === 'all_atom' ? '0.85' : '0.50'} Å
            </span>
            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">
              ≤{heatmapMode === 'all_atom' ? '1.30' : '0.85'} Å
            </span>
            <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-900">
              &gt;{heatmapMode === 'all_atom' ? '1.30' : '0.85'} Å
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
