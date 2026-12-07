import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  BookOpen,
  Box,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  FlaskConical,
  Layers,
  LayoutDashboard,
  Loader2,
  Pin,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  AntibodyType,
  CandidateRow,
  ToolchainSettings,
  WordPreviewDocument,
} from '../types';
import {
  extractBackMutations,
  extractParentalDiffSites,
  parseReportCdrIndices,
  parseResultsCsvWithMeta,
  serializeCuratedCsv,
} from '../utils/parser';
import { getCdrColorToken, getFrColorToken } from '../utils/cdrColors';
import { downloadVerifiedFile } from '../utils/download';
import type { HelpSectionId } from './HelpPage';
import InfoTooltip from './InfoTooltip';
import DreamteamChartsPanel from './DreamteamChartsPanel';
import PdbSuperpositionViewer, { OverlayStructureItem } from './PdbSuperpositionViewer';
import WordReportViewer from './WordReportViewer';

interface ResultsDashboardProps {
  settings: ToolchainSettings;
  remoteContext: {
    batchId: string;
    targetPrefix: string;
    antibodyType: AntibodyType | 'Unknown';
  } | null;
  onClearRemoteContext: () => void;
  onOpenHelp?: (section: HelpSectionId) => void;
}

type StudioTab = 'cockpit' | 'structure3d' | 'word';
type ColumnGroup = 'core' | 'af3' | 'immuno' | 'physchem' | 'all43';
type DemoKey = 'vhvl' | 'vhh';

interface ColumnDef {
  id: string; // Exact original CSV column name (preserved on lossless export)
  label: string; // Clear, unambiguous semantic display header with unit
  vhhLabel?: string; // Modality-specific label for VHH single-domain antibodies
  vhvlOnly?: boolean; // Automatically hidden in VHH mode
  zhHint: string; // Unambiguous Chinese explanation + raw CSV field name
  align?: 'left' | 'right' | 'center';
  sortType?: 'num' | 'str';
  getValue: (r: CandidateRow) => string | number | null | undefined;
  render?: (r: CandidateRow) => React.ReactNode;
}

function fmtNum(val: number | null | undefined, digits = 2): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return val.toFixed(digits);
}

function fmtSignedDelta(val: number, digits = 2, suffix = ''): string {
  const sign = val >= 0 ? '+' : '';
  return `${sign}${val.toFixed(digits)}${suffix}`;
}

function formatShortNo(r: CandidateRow): string {
  const num = Number(r.CleanNo);
  if (Number.isFinite(num) && num > 0) {
    return String(num).padStart(4, '0');
  }
  return r.CleanNo ? r.CleanNo.slice(-4) : r.No || '—';
}

function rowKey(r: CandidateRow): string {
  return `${r.CleanNo}__${r.Name}`;
}

function sortBaselinesPinned(rows: CandidateRow[]): CandidateRow[] {
  const rank = (r: CandidateRow) => {
    if (r.baselineType === 'Parental_Murine' || r.CleanNo === '000000001') return 0;
    if (r.baselineType === 'Humanized_Original' || r.CleanNo === '000000002') return 1;
    return 2;
  };
  return [...rows].sort((a, b) => rank(a) - rank(b));
}

function buildSynthesisFasta(rows: CandidateRow[]): string {
  const lines: string[] = [];
  for (const r of rows) {
    if (r.VH) {
      lines.push(
        `>${r.CleanNo}_${r.Name}_VH | K=${r.Mut_Count} | RMSD=${fmtNum(r.AF3_total_CDR_RMSD, 3)}`
      );
      lines.push(r.VH);
    }
    if (r.VL) {
      lines.push(
        `>${r.CleanNo}_${r.Name}_VL | K=${r.Mut_Count} | RMSD=${fmtNum(r.AF3_total_CDR_RMSD, 3)}`
      );
      lines.push(r.VL);
    }
  }
  return lines.join('\n') + (lines.length > 0 ? '\n' : '');
}

function buildDomainSegments(
  seqLen: number,
  cdrs: Array<{ name: string; start: number; end: number }>
): Array<{ label: string; start: number; end: number; isCdr: boolean }> {
  if (seqLen <= 0 || cdrs.length === 0) return [];
  const sorted = [...cdrs].sort((a, b) => a.start - b.start);
  const segs: Array<{ label: string; start: number; end: number; isCdr: boolean }> = [];
  let cursor = 1;
  let frIdx = 1;
  for (const c of sorted) {
    if (c.start > cursor) {
      segs.push({ label: `FR${frIdx}`, start: cursor, end: c.start - 1, isCdr: false });
      frIdx += 1;
    }
    segs.push({ label: c.name, start: c.start, end: Math.min(seqLen, c.end), isCdr: true });
    cursor = c.end + 1;
  }
  if (cursor <= seqLen) {
    segs.push({ label: `FR${frIdx}`, start: cursor, end: seqLen, isCdr: false });
  }
  return segs;
}

// All 43 _top_dreamteam_report.csv columns with unambiguous semantic labels, units, VHH/VHVL awareness & lossless raw IDs
const ALL_43_COLUMNS: ColumnDef[] = [
  {
    id: 'Mut_No',
    label: 'Mutation Rank (Mut_No)',
    zhHint: 'CSV 原列: Mut_No | 湿实验交付序号（0001/0002 基线为 -，候选体为 1..N）',
    align: 'center',
    sortType: 'num',
    getValue: (r) => {
      const n = Number(r.Mut_No);
      return Number.isFinite(n) && r.Mut_No !== '-' ? n : null;
    },
    render: (r) => (
      <span className="font-mono font-semibold text-slate-700">
        {r.isBaseline ? 'BASE' : r.Mut_No || '—'}
      </span>
    ),
  },
  {
    id: 'No',
    label: 'Variant No (ID)',
    zhHint: 'CSV 原列: No | 9 位唯一候选体流水编号（000000001=鼠源母本，000000002=原始人源化）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => Number(r.CleanNo) || 0,
    render: (r) => (
      <span
        className={`font-mono font-semibold ${
          r.baselineType === 'Parental_Murine'
            ? 'text-rose-700'
            : r.baselineType === 'Humanized_Original'
              ? 'text-amber-700'
              : 'text-slate-800'
        }`}
      >
        {formatShortNo(r)}
      </span>
    ),
  },
  {
    id: 'Name',
    label: 'Variant Name',
    zhHint: 'CSV 原列: Name | 候选分子完整突变命名标识',
    align: 'left',
    sortType: 'str',
    getValue: (r) => r.Name,
    render: (r) => (
      <div className="max-w-[270px]">
        <div className="font-mono text-[12px] font-semibold text-slate-900 truncate" title={r.Name}>
          {r.Name}
        </div>
        {r.baselineType && (
          <span
            className={`inline-flex items-center gap-1 text-[10px] font-mono font-bold uppercase ${
              r.baselineType === 'Parental_Murine' ? 'text-rose-700' : 'text-amber-700'
            }`}
          >
            <Pin className="w-2.5 h-2.5" />
            {r.baselineType === 'Parental_Murine'
              ? 'Pinned #1 · 0001 Parental Anchor'
              : 'Pinned #2 · 0002 Humanized Orig'}
          </span>
        )}
      </div>
    ),
  },
  {
    id: 'Bucket',
    label: 'Mutation Bucket',
    zhHint: 'CSV 原列: Bucket | 突变数量分桶（如 K=3、K=6 或 Baseline）',
    align: 'center',
    sortType: 'str',
    getValue: (r) => r.Bucket || '—',
  },
  {
    id: 'Cluster_ID',
    label: 'Cluster ID',
    zhHint: 'CSV 原列: Cluster_ID | 序列/结构聚类簇编号（保证候选多样性）',
    align: 'center',
    sortType: 'str',
    getValue: (r) => r.Cluster_ID || '—',
  },
  {
    id: 'Selection_Channel',
    label: 'Selection Channel',
    zhHint: 'CSV 原列: Selection_Channel | Stage 5 筛选入选通道',
    align: 'left',
    sortType: 'str',
    getValue: (r) => r.Selection_Channel || '—',
  },
  {
    id: 'Selected_Strategy',
    label: 'Selection Strategy',
    zhHint: 'CSV 原列: Selected_Strategy | 最终候选发牌策略类别',
    align: 'left',
    sortType: 'str',
    getValue: (r) => r.Selected_Strategy || '—',
  },
  {
    id: 'Mut_Count',
    label: 'Back-Mut Count (K)',
    zhHint: 'CSV 原列: Mut_Count | 相对 0002 人源化基线引入的回复突变总点数 K',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.Mut_Count,
    render: (r) => <span className="font-mono font-bold text-slate-900">{r.Mut_Count}</span>,
  },

  // VH / VHH PhysChem (8 cols)
  {
    id: 'VH_Length',
    label: 'VH Length (aa)',
    vhhLabel: 'VHH Length (aa)',
    zhHint: 'CSV 原列: VH_Length | 重链/纳米抗体氨基酸残基长度',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.VH_Length,
    render: (r) => fmtNum(r.VH_Length, 0),
  },
  {
    id: 'VH_MW',
    label: 'VH Mol. Weight (Da)',
    vhhLabel: 'VHH Mol. Weight (Da)',
    zhHint: 'CSV 原列: VH_MW | 重链/VHH 分子量（道尔顿 Da）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.VH_MW,
    render: (r) => fmtNum(r.VH_MW, 1),
  },
  {
    id: 'VH_pI',
    label: 'VH Isoelectric Point (pI)',
    vhhLabel: 'VHH Isoelectric Point (pI)',
    zhHint: 'CSV 原列: VH_pI | 理论等电点 pI（推荐与制剂缓冲液 pH 拉开距离，避免沉淀）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.VH_pI,
    render: (r) => fmtNum(r.VH_pI, 2),
  },
  {
    id: 'VH_GRAVY',
    label: 'VH Hydropathy (GRAVY)',
    vhhLabel: 'VHH Hydropathy (GRAVY)',
    zhHint: 'CSV 原列: VH_GRAVY | 平均亲疏水系数（越负越亲水，过高易聚集）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.VH_GRAVY,
    render: (r) => fmtNum(r.VH_GRAVY, 3),
  },
  {
    id: 'VH_Instability',
    label: 'VH Instability Index',
    vhhLabel: 'VHH Instability Index',
    zhHint: 'CSV 原列: VH_Instability | 蛋白不稳定指数（<40 通常表示体外表达与储存更稳定）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.VH_Instability,
    render: (r) => (
      <span className={r.VH_Instability !== null && r.VH_Instability > 40 ? 'text-amber-700 font-semibold' : ''}>
        {fmtNum(r.VH_Instability, 2)}
      </span>
    ),
  },
  {
    id: 'VH_Charge_pH7.4',
    label: 'VH Net Charge (pH 7.4)',
    vhhLabel: 'VHH Net Charge (pH 7.4)',
    zhHint: 'CSV 原列: VH_Charge_pH7.4 | 生理 pH 7.4 下的净电荷数',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.VH_Charge_pH7_4,
    render: (r) => fmtNum(r.VH_Charge_pH7_4, 2),
  },
  {
    id: 'VH_Glyco_Count',
    label: 'VH N-Glyco Count',
    vhhLabel: 'VHH N-Glyco Count',
    zhHint: 'CSV 原列: VH_Glyco_Count | N-糖基化风险基序 (N-X-S/T) 数量（推荐为 0）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.VH_Glyco_Count,
    render: (r) => (
      <span className={r.VH_Glyco_Count && r.VH_Glyco_Count > 0 ? 'text-rose-700 font-bold' : 'text-emerald-700'}>
        {fmtNum(r.VH_Glyco_Count, 0)}
      </span>
    ),
  },
  {
    id: 'VH_Glyco_Sites',
    label: 'VH N-Glyco Sites',
    vhhLabel: 'VHH N-Glyco Sites',
    zhHint: 'CSV 原列: VH_Glyco_Sites | 检出的 N-糖基化风险位点坐标',
    align: 'left',
    sortType: 'str',
    getValue: (r) => r.VH_Glyco_Sites || '—',
  },

  // VL PhysChem (8 cols, auto-hidden in VHH mode)
  {
    id: 'VL_Length',
    label: 'VL Length (aa)',
    vhvlOnly: true,
    zhHint: 'CSV 原列: VL_Length | 轻链氨基酸残基长度',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.VL_Length,
    render: (r) => fmtNum(r.VL_Length, 0),
  },
  {
    id: 'VL_MW',
    label: 'VL Mol. Weight (Da)',
    vhvlOnly: true,
    zhHint: 'CSV 原列: VL_MW | 轻链分子量（Da）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.VL_MW,
    render: (r) => fmtNum(r.VL_MW, 1),
  },
  {
    id: 'VL_pI',
    label: 'VL Isoelectric Point (pI)',
    vhvlOnly: true,
    zhHint: 'CSV 原列: VL_pI | 轻链理论等电点 pI',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.VL_pI,
    render: (r) => fmtNum(r.VL_pI, 2),
  },
  {
    id: 'VL_GRAVY',
    label: 'VL Hydropathy (GRAVY)',
    vhvlOnly: true,
    zhHint: 'CSV 原列: VL_GRAVY | 轻链平均亲疏水系数',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.VL_GRAVY,
    render: (r) => fmtNum(r.VL_GRAVY, 3),
  },
  {
    id: 'VL_Instability',
    label: 'VL Instability Index',
    vhvlOnly: true,
    zhHint: 'CSV 原列: VL_Instability | 轻链不稳定指数（<40 更稳定）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.VL_Instability,
    render: (r) => (
      <span className={r.VL_Instability !== null && r.VL_Instability > 40 ? 'text-amber-700 font-semibold' : ''}>
        {fmtNum(r.VL_Instability, 2)}
      </span>
    ),
  },
  {
    id: 'VL_Charge_pH7.4',
    label: 'VL Net Charge (pH 7.4)',
    vhvlOnly: true,
    zhHint: 'CSV 原列: VL_Charge_pH7.4 | 轻链 pH 7.4 净电荷',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.VL_Charge_pH7_4,
    render: (r) => fmtNum(r.VL_Charge_pH7_4, 2),
  },
  {
    id: 'VL_Glyco_Count',
    label: 'VL N-Glyco Count',
    vhvlOnly: true,
    zhHint: 'CSV 原列: VL_Glyco_Count | 轻链 N-糖基化风险基序数量（推荐为 0）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.VL_Glyco_Count,
    render: (r) => (
      <span className={r.VL_Glyco_Count && r.VL_Glyco_Count > 0 ? 'text-rose-700 font-bold' : 'text-emerald-700'}>
        {fmtNum(r.VL_Glyco_Count, 0)}
      </span>
    ),
  },
  {
    id: 'VL_Glyco_Sites',
    label: 'VL N-Glyco Sites',
    vhvlOnly: true,
    zhHint: 'CSV 原列: VL_Glyco_Sites | 轻链 N-糖基化风险位点',
    align: 'left',
    sortType: 'str',
    getValue: (r) => r.VL_Glyco_Sites || '—',
  },

  // AF3 Structure (5 cols)
  {
    id: 'AF3_DockQ',
    label: 'AF3 Interface DockQ',
    vhvlOnly: true,
    zhHint: 'CSV 原列: AF3_DockQ | VH/VL 界面配对质量分（0–1，越高越贴合母本界面，推荐 ≥0.90）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.AF3_DockQ,
    render: (r) => (
      <span className={`font-semibold ${r.AF3_DockQ !== null && r.AF3_DockQ >= 0.9 ? 'text-emerald-700' : 'text-slate-800'}`}>
        {fmtNum(r.AF3_DockQ, 3)}
      </span>
    ),
  },
  {
    id: 'AF3_total_CDR_RMSD',
    label: 'AF3 Total CDR RMSD (Å)',
    zhHint: 'CSV 原列: AF3_total_CDR_RMSD | 相对 0001 母本的 CDR 全原子均方根偏差（Å，越低越好，推荐 ≤0.80 Å）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.AF3_total_CDR_RMSD,
    render: (r) => (
      <span
        className={`font-bold ${
          r.AF3_total_CDR_RMSD === null
            ? 'text-slate-400'
            : r.AF3_total_CDR_RMSD <= 0.6
              ? 'text-emerald-700'
              : r.AF3_total_CDR_RMSD <= 1.0
                ? 'text-blue-700'
                : 'text-rose-700'
        }`}
      >
        {fmtNum(r.AF3_total_CDR_RMSD, 3)}
      </span>
    ),
  },
  {
    id: 'AF3_pLDDT',
    label: 'AF3 Confidence (pLDDT)',
    zhHint: 'CSV 原列: AF3_pLDDT | AlphaFold3 残基局部折叠置信度（0–100，越高越可靠）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.AF3_pLDDT,
    render: (r) => fmtNum(r.AF3_pLDDT, 2),
  },
  {
    id: 'AF3_pTM',
    label: 'AF3 Fold Score (pTM)',
    zhHint: 'CSV 原列: AF3_pTM | AlphaFold3 全局折叠拓扑分（0–1，越高越稳健）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.AF3_pTM,
    render: (r) => fmtNum(r.AF3_pTM, 3),
  },
  {
    id: 'AF3_ipTM',
    label: 'AF3 Interface pTM (ipTM)',
    vhvlOnly: true,
    zhHint: 'CSV 原列: AF3_ipTM | VH-VL 双链界面预测置信度（0–1，越高越好）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.AF3_ipTM,
    render: (r) => fmtNum(r.AF3_ipTM, 3),
  },

  // ProGen2 Naturalness (3 cols)
  {
    id: 'ProGen2_VH_PPL',
    label: 'ProGen2 VH Perplexity',
    vhhLabel: 'ProGen2 VHH Perplexity',
    zhHint: 'CSV 原列: ProGen2_VH_PPL | 蛋白语言模型重链/VHH 困惑度（越低越接近天然进化分布）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.ProGen2_VH_PPL,
    render: (r) => fmtNum(r.ProGen2_VH_PPL, 3),
  },
  {
    id: 'ProGen2_VL_PPL',
    label: 'ProGen2 VL Perplexity',
    vhvlOnly: true,
    zhHint: 'CSV 原列: ProGen2_VL_PPL | 蛋白语言模型轻链困惑度（越低越自然）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.ProGen2_VL_PPL,
    render: (r) => fmtNum(r.ProGen2_VL_PPL, 3),
  },
  {
    id: 'ProGen2_Perplexity',
    label: 'ProGen2 Global Perplexity',
    zhHint: 'CSV 原列: ProGen2_Perplexity | 综合语言模型困惑度（越低代表序列自然度与可表达性越佳）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.ProGen2_Perplexity,
    render: (r) => fmtNum(r.ProGen2_Perplexity, 3),
  },

  // Immunogenicity (4 cols)
  {
    id: 'VH_DRB1_Score',
    label: 'VH HLA-DRB1 Score',
    vhhLabel: 'VHH HLA-DRB1 Score',
    zhHint: 'CSV 原列: VH_DRB1_Score | NetMHCIIpan 预测重链/VHH MHC-II 强结合表位负荷（越低越安全）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.VH_DRB1_Score,
    render: (r) => fmtNum(r.VH_DRB1_Score, 1),
  },
  {
    id: 'VL_DRB1_Score',
    label: 'VL HLA-DRB1 Score',
    vhvlOnly: true,
    zhHint: 'CSV 原列: VL_DRB1_Score | NetMHCIIpan 预测轻链 MHC-II 结合表位负荷（越低越安全）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.VL_DRB1_Score,
    render: (r) => fmtNum(r.VL_DRB1_Score, 1),
  },
  {
    id: 'Global_DRB1_Score',
    label: 'Global HLA-DRB1 Score',
    zhHint: 'CSV 原列: Global_DRB1_Score | 全分子 HLA-DRB1 免疫原性表位总分（越低越好）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.Global_DRB1_Score,
    render: (r) => fmtNum(r.Global_DRB1_Score, 1),
  },
  {
    id: 'Predicted_ADA_Rate(%)',
    label: 'Predicted ADA Rate (%)',
    zhHint: 'CSV 原列: Predicted_ADA_Rate(%) | 预测临床抗药抗体发生率（%，越低临床安全性越高）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.Predicted_ADA_Rate,
    render: (r) => (
      <span
        className={`font-semibold ${
          r.Predicted_ADA_Rate !== null && r.Predicted_ADA_Rate <= 11
            ? 'text-emerald-700'
            : r.Predicted_ADA_Rate !== null && r.Predicted_ADA_Rate >= 15
              ? 'text-rose-700'
              : 'text-slate-800'
        }`}
      >
        {r.Predicted_ADA_Rate !== null ? `${r.Predicted_ADA_Rate.toFixed(2)}%` : '—'}
      </span>
    ),
  },

  // Germline & Humanness (7 cols)
  {
    id: 'Germline Content',
    label: 'Total Germline Identity (%)',
    zhHint: 'CSV 原列: Germline Content | BioPhi OASIS 人源种系同源率（%，越高人源化越充分）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.Germline_Content,
    render: (r) => (
      <span className="font-semibold text-blue-800">
        {r.Germline_Content !== null ? `${r.Germline_Content.toFixed(2)}%` : '—'}
      </span>
    ),
  },
  {
    id: 'Heavy Germline Content',
    label: 'Heavy Germline Identity (%)',
    vhhLabel: 'VHH Germline Identity (%)',
    zhHint: 'CSV 原列: Heavy Germline Content | 重链/VHH 人源种系同源率（%）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.Heavy_Germline_Content,
    render: (r) => (r.Heavy_Germline_Content !== null ? `${r.Heavy_Germline_Content.toFixed(2)}%` : '—'),
  },
  {
    id: 'Light Germline Content',
    label: 'Light Germline Identity (%)',
    vhvlOnly: true,
    zhHint: 'CSV 原列: Light Germline Content | 轻链人源种系同源率（%）',
    align: 'right',
    sortType: 'num',
    getValue: (r) => r.Light_Germline_Content,
    render: (r) => (r.Light_Germline_Content !== null ? `${r.Light_Germline_Content.toFixed(2)}%` : '—'),
  },
  {
    id: 'Heavy V Germline',
    label: 'Heavy V-Gene',
    vhhLabel: 'VHH V-Gene',
    zhHint: 'CSV 原列: Heavy V Germline | 最匹配的人源重链 V 基因家族',
    align: 'left',
    sortType: 'str',
    getValue: (r) => r.Heavy_V_Germline || '—',
  },
  {
    id: 'Heavy J Germline',
    label: 'Heavy J-Gene',
    vhhLabel: 'VHH J-Gene',
    zhHint: 'CSV 原列: Heavy J Germline | 最匹配的人源重链 J 基因',
    align: 'left',
    sortType: 'str',
    getValue: (r) => r.Heavy_J_Germline || '—',
  },
  {
    id: 'Light V Germline',
    label: 'Light V-Gene',
    vhvlOnly: true,
    zhHint: 'CSV 原列: Light V Germline | 最匹配的人源轻链 V 基因家族',
    align: 'left',
    sortType: 'str',
    getValue: (r) => r.Light_V_Germline || '—',
  },
  {
    id: 'Light J Germline',
    label: 'Light J-Gene',
    vhvlOnly: true,
    zhHint: 'CSV 原列: Light J Germline | 最匹配的人源轻链 J 基因',
    align: 'left',
    sortType: 'str',
    getValue: (r) => r.Light_J_Germline || '—',
  },
];

const COL_MAP = new Map(ALL_43_COLUMNS.map((c) => [c.id, c]));

const COLUMN_GROUP_DEFS: Record<ColumnGroup, { baseLabel: string; colIds: string[] }> = {
  core: {
    baseLabel: 'Core Decision',
    colIds: [
      'Mut_No',
      'No',
      'Name',
      'Bucket',
      'Mut_Count',
      'AF3_total_CDR_RMSD',
      'AF3_DockQ',
      'AF3_pLDDT',
      'AF3_pTM',
      'ProGen2_Perplexity',
      'Global_DRB1_Score',
      'Predicted_ADA_Rate(%)',
      'Germline Content',
    ],
  },
  af3: {
    baseLabel: 'AF3 & Naturalness',
    colIds: [
      'Mut_No',
      'No',
      'Name',
      'Bucket',
      'Cluster_ID',
      'Selection_Channel',
      'Selected_Strategy',
      'Mut_Count',
      'AF3_DockQ',
      'AF3_total_CDR_RMSD',
      'AF3_pLDDT',
      'AF3_pTM',
      'AF3_ipTM',
      'ProGen2_VH_PPL',
      'ProGen2_VL_PPL',
      'ProGen2_Perplexity',
    ],
  },
  immuno: {
    baseLabel: 'Immuno & Germline',
    colIds: [
      'Mut_No',
      'No',
      'Name',
      'Mut_Count',
      'VH_DRB1_Score',
      'VL_DRB1_Score',
      'Global_DRB1_Score',
      'Predicted_ADA_Rate(%)',
      'Germline Content',
      'Heavy Germline Content',
      'Light Germline Content',
      'Heavy V Germline',
      'Heavy J Germline',
      'Light V Germline',
      'Light J Germline',
    ],
  },
  physchem: {
    baseLabel: 'PhysChem',
    colIds: [
      'Mut_No',
      'No',
      'Name',
      'VH_Length',
      'VH_MW',
      'VH_pI',
      'VH_GRAVY',
      'VH_Instability',
      'VH_Charge_pH7.4',
      'VH_Glyco_Count',
      'VH_Glyco_Sites',
      'VL_Length',
      'VL_MW',
      'VL_pI',
      'VL_GRAVY',
      'VL_Instability',
      'VL_Charge_pH7.4',
      'VL_Glyco_Count',
      'VL_Glyco_Sites',
    ],
  },
  all43: {
    baseLabel: 'All Columns',
    colIds: ALL_43_COLUMNS.map((c) => c.id),
  },
};

export default function ResultsDashboard({
  settings,
  remoteContext,
  onClearRemoteContext,
  onOpenHelp,
}: ResultsDashboardProps) {
  const [loading, setLoading] = useState(false);
  const [isDemoMode, setIsDemoMode] = useState(false);
  const [activeDemoKey, setActiveDemoKey] = useState<DemoKey>('vhvl');
  const [demoTargetPrefix, setDemoTargetPrefix] = useState<string>('Demo_VHVL_mAb01');
  const [loadedAntibodyType, setLoadedAntibodyType] = useState<AntibodyType | null>(null);
  const [sourceLabel, setSourceLabel] = useState<string>('');
  const [studioTab, setStudioTab] = useState<StudioTab>('cockpit');
  const [datasetMode, setDatasetMode] = useState<'dreamteam' | 'dashboard'>('dreamteam');

  const [dreamteamRows, setDreamteamRows] = useState<CandidateRow[]>([]);
  const [originalDreamteamRows, setOriginalDreamteamRows] = useState<CandidateRow[]>([]);
  const [dreamteamHeaders, setDreamteamHeaders] = useState<string[]>([]);
  const [dashboardRows, setDashboardRows] = useState<CandidateRow[]>([]);
  const [dashboardHeaders, setDashboardHeaders] = useState<string[]>([]);
  const [reportTxt, setReportTxt] = useState<string>('');
  const [hasOrigBackup, setHasOrigBackup] = useState(false);
  const [hasWordReport, setHasWordReport] = useState(false);
  const [availableStage3Pdbs, setAvailableStage3Pdbs] = useState<string[]>([]);
  const [showReportModal, setShowReportModal] = useState(false);

  // Candidate selection & Script 18 export state
  const [excludedKeys, setExcludedKeys] = useState<Set<string>>(new Set());
  const [hideExcluded, setHideExcluded] = useState(false);
  const [syncFastaOnRegen, setSyncFastaOnRegen] = useState(true);
  const [regeneratingWord, setRegeneratingWord] = useState(false);
  const [restoringOrig, setRestoringOrig] = useState(false);
  const [hasReordered, setHasReordered] = useState(false);

  // Radar comparison & chart-table scope sync
  const [radarKeys, setRadarKeys] = useState<string[] | null>(null);
  const [chartsUseFiltered, setChartsUseFiltered] = useState(false);

  // Table view, multi-criteria filters, pagination & dynamic sorting
  const [columnGroup, setColumnGroup] = useState<ColumnGroup>('core');
  const [search, setSearch] = useState('');
  const [kFilter, setKFilter] = useState<string>('ALL');
  const [zeroGlycoOnly, setZeroGlycoOnly] = useState(false);
  const [stage3PdbOnly, setStage3PdbOnly] = useState(false);
  const [maxRmsd, setMaxRmsd] = useState<string>('');
  const [minQuality, setMinQuality] = useState<string>('');
  const [minGermline, setMinGermline] = useState<string>('');
  const [maxAda, setMaxAda] = useState<string>('');
  const [maxDrb1, setMaxDrb1] = useState<string>('');
  const [sortColId, setSortColId] = useState<string | null>(null);
  const [sortAsc, setSortAsc] = useState<boolean>(true);
  const [pageSize, setPageSize] = useState<number>(25);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [selectedRow, setSelectedRow] = useState<CandidateRow | null>(null);

  // 3D PDB Superposition state
  const [active3dCandidate, setActive3dCandidate] = useState<CandidateRow | null>(null);
  const [rail3dSearch, setRail3dSearch] = useState('');
  const [rail3dStage3Only, setRail3dStage3Only] = useState(false);
  const [pdbLoading, setPdbLoading] = useState(false);
  const [pdbError, setPdbError] = useState<string | null>(null);
  const [pdbPayload, setPdbPayload] = useState<{
    parentalPdb: string;
    candidatePdb: string;
    parentalFile?: string;
    candidateFile?: string;
    sourceStage?: string;
    isApproximateDemo?: boolean;
    demoNote?: string;
  } | null>(null);
  const [overlayStructures, setOverlayStructures] = useState<OverlayStructureItem[]>([]);
  const overlayStructuresRef = useRef<OverlayStructureItem[]>([]);
  overlayStructuresRef.current = overlayStructures;
  const pdbFetchSeqRef = useRef(0);
  const pdbCacheRef = useRef<
    Map<
      string,
      {
        parentalPdb: string;
        candidatePdb: string;
        parentalFile?: string;
        candidateFile?: string;
        sourceStage?: string;
        isApproximateDemo?: boolean;
        demoNote?: string;
      }
    >
  >(new Map());

  // Word (.docx) Online Preview state
  const [wordDoc, setWordDoc] = useState<WordPreviewDocument | null>(null);
  const [wordLoading, setWordLoading] = useState(false);
  const [wordError, setWordError] = useState<string | null>(null);

  const uploadCuratedCsvRef = useRef<HTMLInputElement>(null);

  // Build quick lookup set of exact Stage 3 PDB CleanNos & filenames
  const stage3Lookup = useMemo(() => {
    const filenames = new Set(availableStage3Pdbs);
    const cleanNos = new Set<string>();
    for (const f of availableStage3Pdbs) {
      const m = f.match(/^(\d{4,12})_/);
      if (m) cleanNos.add(m[1].padStart(9, '0'));
    }
    return { filenames, cleanNos };
  }, [availableStage3Pdbs]);

  const hasExactStage3Pdb = useCallback(
    (r: CandidateRow): boolean => {
      if (availableStage3Pdbs.length === 0) return false;
      if (r.CleanNo && stage3Lookup.cleanNos.has(r.CleanNo)) return true;
      const pred = (r.AF3_predict || '').split(/[/\\]/).pop() || '';
      if (pred && stage3Lookup.filenames.has(pred)) return true;
      return false;
    },
    [availableStage3Pdbs.length, stage3Lookup]
  );

  const pickDefault3dCandidate = (rows: CandidateRow[], s3Files: string[]): CandidateRow | null => {
    const s3Nums = new Set<string>();
    for (const f of s3Files) {
      const m = f.match(/^(\d{4,12})_/);
      if (m) s3Nums.add(m[1].padStart(9, '0'));
    }
    const exactNonBase = rows.find((r) => !r.isBaseline && s3Nums.has(r.CleanNo));
    if (exactNonBase) return exactNonBase;
    return rows.find((r) => !r.isBaseline) || rows[0] || null;
  };

  const loadRemoteResults = useCallback(async () => {
    if (!remoteContext) return;
    setLoading(true);
    setIsDemoMode(false);
    try {
      const q = new URLSearchParams({ remoteBasePath: settings.remoteBasePath });
      const res = await fetch(
        `/api/jobs/${encodeURIComponent(remoteContext.batchId)}/results/${encodeURIComponent(
          remoteContext.targetPrefix
        )}?${q.toString()}`
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to read remote results');

      const dashParsed = data.dashboardCsv
        ? parseResultsCsvWithMeta(data.dashboardCsv)
        : { headers: [], rows: [] };
      const dreamParsed = data.dreamteamCsv
        ? parseResultsCsvWithMeta(data.dreamteamCsv)
        : { headers: [], rows: [] };
      const s3List: string[] = Array.isArray(data.availableStage3Pdbs) ? data.availableStage3Pdbs : [];

      setDashboardRows(dashParsed.rows);
      setDashboardHeaders(dashParsed.headers);
      setDreamteamRows(dreamParsed.rows);
      setOriginalDreamteamRows(dreamParsed.rows);
      setDreamteamHeaders(dreamParsed.headers);
      setReportTxt(data.reportTxt || '');
      setHasOrigBackup(Boolean(data.hasOrigBackup));
      setHasWordReport(Boolean(data.hasWordReport));
      setAvailableStage3Pdbs(s3List);
      setLoadedAntibodyType(
        remoteContext.antibodyType === 'VHH' || remoteContext.antibodyType === 'VHVL'
          ? remoteContext.antibodyType
          : null
      );
      setSourceLabel(`Remote HPC · ${remoteContext.batchId} / ${remoteContext.targetPrefix}`);
      setDatasetMode(dreamParsed.rows.length > 0 ? 'dreamteam' : 'dashboard');
      setExcludedKeys(new Set());
      setHideExcluded(false);
      setChartsUseFiltered(false);
      setRadarKeys(null);
      setHasReordered(false);
      setSortColId(null);
      setSearch('');
      setKFilter('ALL');
      setZeroGlycoOnly(false);
      setStage3PdbOnly(false);
      setMaxRmsd('');
      setMinQuality('');
      setMinGermline('');
      setMaxAda('');
      setMaxDrb1('');
      setCurrentPage(1);
      setSelectedRow(null);
      setWordDoc(null);
      setWordError(null);
      setPdbPayload(null);
      setPdbError(null);
      setRail3dSearch('');
      setRail3dStage3Only(false);

      const activePool = dreamParsed.rows.length > 0 ? dreamParsed.rows : dashParsed.rows;
      setActive3dCandidate(pickDefault3dCandidate(activePool, s3List));

      if (dashParsed.rows.length === 0 && dreamParsed.rows.length === 0) {
        toast.error('No Dreamteam or Dashboard CSV has been generated for this target yet.');
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to load remote results.');
    } finally {
      setLoading(false);
    }
  }, [remoteContext, settings.remoteBasePath]);

  const loadDemoTarget = useCallback(
    async (demoKey: DemoKey = activeDemoKey) => {
      onClearRemoteContext();
      setLoading(true);
      try {
        const res = await fetch(`/api/demo/results?demo=${encodeURIComponent(demoKey)}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to load built-in demo target');

        const dreamParsed = data.dreamteamCsv
          ? parseResultsCsvWithMeta(data.dreamteamCsv)
          : { headers: [], rows: [] };
        const dashParsed = data.dashboardCsv
          ? parseResultsCsvWithMeta(data.dashboardCsv)
          : { headers: [], rows: [] };
        const s3List: string[] = Array.isArray(data.availableStage3Pdbs) ? data.availableStage3Pdbs : [];

        setIsDemoMode(true);
        setActiveDemoKey(demoKey);
        setDemoTargetPrefix(data.targetPrefix || (demoKey === 'vhh' ? 'Demo_VHH_Nb01' : 'Demo_VHVL_mAb01'));
        setLoadedAntibodyType(data.antibodyType === 'VHH' ? 'VHH' : 'VHVL');
        setDreamteamRows(dreamParsed.rows);
        setOriginalDreamteamRows(dreamParsed.rows);
        setDreamteamHeaders(dreamParsed.headers);
        setDashboardRows(dashParsed.rows);
        setDashboardHeaders(dashParsed.headers);
        setReportTxt(data.reportTxt || '');
        setHasOrigBackup(false);
        setHasWordReport(Boolean(data.hasWordReport));
        setAvailableStage3Pdbs(s3List);
        setSourceLabel(
          `Built-in ${data.antibodyType || (demoKey === 'vhh' ? 'VHH' : 'VHVL')} Demo · ${data.targetPrefix}`
        );
        setDatasetMode('dreamteam');
        setExcludedKeys(new Set());
        setHideExcluded(false);
        setChartsUseFiltered(false);
        setRadarKeys(null);
        setHasReordered(false);
        setSortColId(null);
        setSearch('');
        setKFilter('ALL');
        setZeroGlycoOnly(false);
        setStage3PdbOnly(false);
        setMaxRmsd('');
        setMinQuality('');
        setMinGermline('');
        setMaxAda('');
        setMaxDrb1('');
        setCurrentPage(1);
        setSelectedRow(null);
        setWordDoc(null);
        setWordError(null);
        setPdbPayload(null);
        setPdbError(null);
        setRail3dSearch('');
        setRail3dStage3Only(s3List.length > 0 && dreamParsed.rows.length > s3List.length);

        setActive3dCandidate(pickDefault3dCandidate(dreamParsed.rows, s3List));
        toast.success(
          `Loaded ${data.antibodyType} Demo ${data.targetPrefix} (${dreamParsed.rows.length} Dreamteam rows, ${s3List.length} AF3 PDBs).`
        );
      } catch (err: any) {
        toast.error(err.message || 'Failed to load demo target.');
      } finally {
        setLoading(false);
      }
    },
    [activeDemoKey, onClearRemoteContext]
  );

  useEffect(() => {
    if (remoteContext) {
      loadRemoteResults();
    }
  }, [remoteContext, loadRemoteResults]);

  // Escape key dismissal for Candidate Detail Drawer and CDR Boundary Report Modal
  useEffect(() => {
    if (!selectedRow && !showReportModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (showReportModal) setShowReportModal(false);
      else if (selectedRow) setSelectedRow(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedRow, showReportModal]);

  // Fetch Word (.docx) preview on demand (with timeout guard; errors stop auto-retry until user clicks Refresh)
  const fetchWordPreview = useCallback(async () => {
    if (!remoteContext && !isDemoMode) return;
    setWordLoading(true);
    setWordError(null);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 180000);
    try {
      const url = remoteContext
        ? `/api/jobs/${encodeURIComponent(remoteContext.batchId)}/word-preview/${encodeURIComponent(
            remoteContext.targetPrefix
          )}?${new URLSearchParams({ remoteBasePath: settings.remoteBasePath }).toString()}`
        : `/api/demo/word-preview?demo=${encodeURIComponent(activeDemoKey)}`;
      const res = await fetch(url, { signal: controller.signal });
      const rawText = await res.text();
      let data: any = null;
      try {
        data = JSON.parse(rawText);
      } catch {
        data = { error: rawText || `HTTP ${res.status}` };
      }
      if (!res.ok) throw new Error(data?.error || `Failed to parse Word report (HTTP ${res.status})`);
      setWordDoc(data);
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        setWordError('远程 Word 报告加载超时（超过 180 秒），请检查 SSH 网络后点击重试或直接下载查看');
      } else {
        setWordError(err?.message || 'Failed to load Word report preview');
      }
    } finally {
      window.clearTimeout(timeoutId);
      setWordLoading(false);
    }
  }, [remoteContext, isDemoMode, activeDemoKey, settings.remoteBasePath]);

  const handleUploadLocalDocx = useCallback(async (file: File) => {
    setWordLoading(true);
    setWordError(null);
    try {
      const buf = await file.arrayBuffer();
      const res = await fetch('/api/word-preview/upload', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
          'x-file-name': encodeURIComponent(file.name),
        },
        body: buf,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to parse local .docx file');
      setWordDoc(data);
      toast.success(`Loaded local Word report: ${file.name}`);
    } catch (err: any) {
      const msg = err.message || 'Failed to parse local .docx file';
      setWordError(msg);
      toast.error(msg);
    } finally {
      setWordLoading(false);
    }
  }, []);

  useEffect(() => {
    if (
      studioTab === 'word' &&
      !wordDoc &&
      !wordLoading &&
      !wordError &&
      (remoteContext || isDemoMode)
    ) {
      fetchWordPreview();
    }
  }, [studioTab, wordDoc, wordLoading, wordError, remoteContext, isDemoMode, fetchWordPreview]);

  // Shared cached PDB fetcher supporting both Primary inspection and arbitrary Multi-Structure Overlays
  const requestCandidatePdb = useCallback(
    async (cand: CandidateRow) => {
      const scopeKey = remoteContext
        ? `remote:${remoteContext.batchId}:${remoteContext.targetPrefix}`
        : `demo:${activeDemoKey}`;
      const cacheKey = `${scopeKey}::${rowKey(cand)}`;
      const cached = pdbCacheRef.current.get(cacheKey);
      if (cached) return cached;

      const predictSource = cand.AF3_predict || '';
      const templateSource = cand.AF3_template || '';
      const predictFile = predictSource.split(/[/\\]/).pop() || '';
      const templateFile = templateSource.split(/[/\\]/).pop() || '';

      const params = new URLSearchParams({
        cleanNo: cand.CleanNo,
        candidateName: cand.Name,
        predictFile,
        templateFile,
      });
      if (remoteContext) {
        params.set('remoteBasePath', settings.remoteBasePath);
      } else {
        params.set('demo', activeDemoKey);
      }

      const url = remoteContext
        ? `/api/jobs/${encodeURIComponent(remoteContext.batchId)}/pdb/${encodeURIComponent(
            remoteContext.targetPrefix
          )}?${params.toString()}`
        : `/api/demo/pdb?${params.toString()}`;

      const res = await fetch(url);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to load AF3 PDB structures');
      pdbCacheRef.current.set(cacheKey, data);
      return data;
    },
    [remoteContext, activeDemoKey, settings.remoteBasePath]
  );

  // Clear overlays & cache when switching dataset context
  useEffect(() => {
    setOverlayStructures([]);
    pdbCacheRef.current.clear();
  }, [remoteContext?.batchId, remoteContext?.targetPrefix, activeDemoKey, isDemoMode]);

  // Fetch AF3 PDB superposition pair whenever Structure 3D tab is open & candidate changes (race-guarded)
  const fetchPdbForCandidate = useCallback(
    async (cand: CandidateRow) => {
      if (!remoteContext && !isDemoMode) return;
      const seq = ++pdbFetchSeqRef.current;
      setPdbLoading(true);
      setPdbError(null);
      try {
        const data = await requestCandidatePdb(cand);
        if (seq !== pdbFetchSeqRef.current) return;
        setPdbPayload(data);
      } catch (err: any) {
        if (seq !== pdbFetchSeqRef.current) return;
        setPdbError(err.message || 'Failed to load AF3 PDB structures');
        setPdbPayload(null);
      } finally {
        if (seq === pdbFetchSeqRef.current) {
          setPdbLoading(false);
        }
      }
    },
    [remoteContext, isDemoMode, requestCandidatePdb]
  );

  // Toggle any additional candidate in the 3D multi-structure superposition
  const toggleOverlayCandidate = useCallback(
    async (cand: CandidateRow) => {
      const id = `cand:${rowKey(cand)}`;
      if (overlayStructuresRef.current.some((item) => item.id === id)) {
        setOverlayStructures((prev) => prev.filter((item) => item.id !== id));
        return;
      }

      const label =
        cand.baselineType === 'Parental_Murine'
          ? '0001 Parental'
          : cand.baselineType === 'Humanized_Original'
            ? '0002 Humanized'
            : `#${formatShortNo(cand)} · K=${cand.Mut_Count}`;

      setOverlayStructures((prev) => {
        if (prev.some((item) => item.id === id)) return prev;
        return [...prev, { id, label, row: cand, pdb: null, loading: true, error: null }];
      });

      if (!remoteContext && !isDemoMode) {
        setOverlayStructures((prev) =>
          prev.map((item) =>
            item.id === id
              ? { ...item, loading: false, error: 'Use Upload .pdb in local CSV mode' }
              : item
          )
        );
        return;
      }

      try {
        const data = await requestCandidatePdb(cand);
        setOverlayStructures((prev) =>
          prev.map((item) =>
            item.id === id
              ? {
                  ...item,
                  pdb: data.candidatePdb,
                  fileName: data.candidateFile,
                  loading: false,
                  error: null,
                }
              : item
          )
        );
      } catch (err: any) {
        setOverlayStructures((prev) =>
          prev.map((item) =>
            item.id === id
              ? { ...item, loading: false, error: err.message || 'Failed to load PDB' }
              : item
          )
        );
      }
    },
    [remoteContext, isDemoMode, requestCandidatePdb]
  );

  const handleRemoveOverlay = useCallback((id: string) => {
    setOverlayStructures((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const handleClearOverlays = useCallback(() => {
    setOverlayStructures([]);
  }, []);

  const handleUploadLocalOverlayPdb = useCallback((fileName: string, pdbText: string) => {
    const id = `local:${Date.now()}:${fileName}`;
    const shortName = fileName.replace(/\.pdb$/i, '').slice(0, 24);
    setOverlayStructures((prev) => [
      ...prev,
      {
        id,
        label: shortName,
        pdb: pdbText,
        fileName,
        loading: false,
        error: null,
        isLocalUpload: true,
      },
    ]);
    toast.success(`Added local structure to 3D overlay: ${fileName}`);
  }, []);

  useEffect(() => {
    if (studioTab === 'structure3d' && active3dCandidate && (remoteContext || isDemoMode)) {
      fetchPdbForCandidate(active3dCandidate);
    }
  }, [studioTab, active3dCandidate, remoteContext, isDemoMode, fetchPdbForCandidate]);

  const activeRows = useMemo(() => {
    if (datasetMode === 'dreamteam' && dreamteamRows.length > 0) return dreamteamRows;
    if (dashboardRows.length > 0) return dashboardRows;
    return dreamteamRows;
  }, [datasetMode, dreamteamRows, dashboardRows]);

  const activeHeaders = useMemo(() => {
    if (datasetMode === 'dreamteam' && dreamteamRows.length > 0) return dreamteamHeaders;
    if (dashboardRows.length > 0) return dashboardHeaders;
    return dreamteamHeaders;
  }, [datasetMode, dreamteamRows.length, dashboardRows.length, dreamteamHeaders, dashboardHeaders]);

  const isDreamteamActive = datasetMode === 'dreamteam' && dreamteamRows.length > 0;
  const reportCdrs = useMemo(() => parseReportCdrIndices(reportTxt), [reportTxt]);

  // Automatic VHH vs VHVL modality detection
  const isVhh = useMemo(() => {
    if (loadedAntibodyType === 'VHH') return true;
    if (loadedAntibodyType === 'VHVL') return false;
    if (activeRows.length === 0) return false;
    return !activeRows.some((r) => Boolean(r.VL && r.VL.trim()));
  }, [loadedAntibodyType, activeRows]);

  const parentalBaseline = useMemo(
    () => activeRows.find((r) => r.baselineType === 'Parental_Murine') || null,
    [activeRows]
  );
  const humanizedBaseline = useMemo(
    () => activeRows.find((r) => r.baselineType === 'Humanized_Original') || null,
    [activeRows]
  );

  // Permanently pinned 0001 (Parental_Murine) as Row 1 and 0002 (Humanized_Original) as Row 2
  const pinnedBaselines = useMemo(
    () => sortBaselinesPinned(activeRows.filter((r) => r.isBaseline)),
    [activeRows]
  );

  // Retained Dreamteam rows ALWAYS start with pinned 0001 & 0002 followed by retained variants (respects active sort)
  const retainedDreamteamRows = useMemo(() => {
    const bases = sortBaselinesPinned(dreamteamRows.filter((r) => r.isBaseline));
    const vars = dreamteamRows.filter((r) => !r.isBaseline && !excludedKeys.has(rowKey(r)));
    if (!sortColId) return [...bases, ...vars];
    const colDef = COL_MAP.get(sortColId);
    if (!colDef) return [...bases, ...vars];
    const sortedVars = [...vars].sort((a, b) => {
      const va = colDef.getValue(a);
      const vb = colDef.getValue(b);
      if (va === null || va === undefined || va === '') return 1;
      if (vb === null || vb === undefined || vb === '') return -1;
      if (colDef.sortType === 'num') {
        return sortAsc ? Number(va) - Number(vb) : Number(vb) - Number(va);
      }
      return sortAsc ? String(va).localeCompare(String(vb)) : String(vb).localeCompare(String(va));
    });
    return [...bases, ...sortedVars];
  }, [dreamteamRows, excludedKeys, sortColId, sortAsc]);

  const retainedVariantCount = useMemo(
    () => retainedDreamteamRows.filter((r) => !r.isBaseline).length,
    [retainedDreamteamRows]
  );
  const totalDreamteamVariantCount = useMemo(
    () => dreamteamRows.filter((r) => !r.isBaseline).length,
    [dreamteamRows]
  );
  const baselineCount = useMemo(
    () => dreamteamRows.filter((r) => r.isBaseline).length,
    [dreamteamRows]
  );
  const hasPurgedRows =
    originalDreamteamRows.length > 0 && dreamteamRows.length < originalDreamteamRows.length;

  const hasActiveFilters = Boolean(
    search.trim() ||
      kFilter !== 'ALL' ||
      zeroGlycoOnly ||
      stage3PdbOnly ||
      maxRmsd.trim() ||
      minQuality.trim() ||
      minGermline.trim() ||
      maxAda.trim() ||
      maxDrb1.trim()
  );

  const clearAllFilters = () => {
    setSearch('');
    setKFilter('ALL');
    setZeroGlycoOnly(false);
    setStage3PdbOnly(false);
    setMaxRmsd('');
    setMinQuality('');
    setMinGermline('');
    setMaxAda('');
    setMaxDrb1('');
  };

  const applyWetLabPreset = () => {
    const hasAdaData = activeRows.some((r) => !r.isBaseline && r.Predicted_ADA_Rate !== null);
    setSearch('');
    setKFilter('ALL');
    setMaxRmsd(isVhh ? '1.10' : '0.85');
    setMinQuality(isVhh ? '90' : '0.90');
    setMinGermline('');
    setMaxAda(hasAdaData ? '12' : '');
    setMaxDrb1('');
    setZeroGlycoOnly(true);
    setSortColId('AF3_total_CDR_RMSD');
    setSortAsc(true);
    toast.success(
      isVhh
        ? 'Applied Wet-Lab Ready VHH filter (AF3 RMSD ≤ 1.10 Å, pLDDT ≥ 90, Glyco = 0).'
        : 'Applied Wet-Lab Ready VHVL filter (AF3 RMSD ≤ 0.85 Å, DockQ ≥ 0.90, Glyco = 0).'
    );
  };

  const kValues = useMemo(() => {
    const s = new Set<number>();
    activeRows.forEach((r) => {
      if (!r.isBaseline) s.add(r.Mut_Count);
    });
    return Array.from(s).sort((a, b) => a - b);
  }, [activeRows]);

  const getGroupColumns = useCallback(
    (gKey: ColumnGroup): ColumnDef[] => {
      return COLUMN_GROUP_DEFS[gKey].colIds
        .map((id) => COL_MAP.get(id))
        .filter((c): c is ColumnDef => Boolean(c && (!isVhh || !c.vhvlOnly)));
    },
    [isVhh]
  );

  const visibleColumns = useMemo(() => getGroupColumns(columnGroup), [columnGroup, getGroupColumns]);

  // Filter & sort ONLY non-baseline variants; 0001 and 0002 remain permanently pinned at Row 1 & Row 2!
  const filteredSortedVariants = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rmsdCap = maxRmsd.trim() !== '' ? Number(maxRmsd) : null;
    const qualFloor = minQuality.trim() !== '' ? Number(minQuality) : null;
    const germFloor = minGermline.trim() !== '' ? Number(minGermline) : null;
    const adaCap = maxAda.trim() !== '' ? Number(maxAda) : null;
    const drb1Cap = maxDrb1.trim() !== '' ? Number(maxDrb1) : null;

    if (kFilter === 'BASELINE') return [];

    const list = activeRows.filter((row) => {
      if (row.isBaseline) return false;
      if (isDreamteamActive && hideExcluded && excludedKeys.has(rowKey(row))) {
        return false;
      }
      if (q) {
        const hay = `${row.CleanNo} ${row.No} ${row.Name} ${row.Mut_No || ''} ${row.Bucket || ''} ${
          row.Heavy_V_Germline || ''
        } ${row.Light_V_Germline || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (kFilter !== 'ALL' && row.Mut_Count !== Number(kFilter)) {
        return false;
      }
      if (zeroGlycoOnly) {
        const gH = row.VH_Glyco_Count ?? 0;
        const gL = isVhh ? 0 : (row.VL_Glyco_Count ?? 0);
        if (gH > 0 || gL > 0) return false;
      }
      if (stage3PdbOnly && !hasExactStage3Pdb(row)) {
        return false;
      }
      if (rmsdCap !== null && Number.isFinite(rmsdCap)) {
        if (row.AF3_total_CDR_RMSD === null || row.AF3_total_CDR_RMSD > rmsdCap) return false;
      }
      if (qualFloor !== null && Number.isFinite(qualFloor)) {
        const metricVal = isVhh ? row.AF3_pLDDT : row.AF3_DockQ;
        if (metricVal === null || metricVal < qualFloor) return false;
      }
      if (germFloor !== null && Number.isFinite(germFloor)) {
        if (row.Germline_Content === null || row.Germline_Content < germFloor) return false;
      }
      if (adaCap !== null && Number.isFinite(adaCap)) {
        if (row.Predicted_ADA_Rate === null || row.Predicted_ADA_Rate > adaCap) return false;
      }
      if (drb1Cap !== null && Number.isFinite(drb1Cap)) {
        if (row.Global_DRB1_Score === null || row.Global_DRB1_Score > drb1Cap) return false;
      }
      return true;
    });

    if (!sortColId) return list;
    const colDef = COL_MAP.get(sortColId);
    if (!colDef) return list;

    return [...list].sort((a, b) => {
      const va = colDef.getValue(a);
      const vb = colDef.getValue(b);
      if (va === null || va === undefined || va === '') return 1;
      if (vb === null || vb === undefined || vb === '') return -1;
      if (colDef.sortType === 'num') {
        return sortAsc ? Number(va) - Number(vb) : Number(vb) - Number(va);
      }
      return sortAsc
        ? String(va).localeCompare(String(vb))
        : String(vb).localeCompare(String(va));
    });
  }, [
    activeRows,
    isDreamteamActive,
    hideExcluded,
    excludedKeys,
    search,
    kFilter,
    zeroGlycoOnly,
    stage3PdbOnly,
    hasExactStage3Pdb,
    isVhh,
    maxRmsd,
    minQuality,
    minGermline,
    maxAda,
    maxDrb1,
    sortColId,
    sortAsc,
  ]);

  // Reset pagination when filters/sort change
  useEffect(() => {
    setCurrentPage(1);
  }, [
    search,
    kFilter,
    zeroGlycoOnly,
    stage3PdbOnly,
    maxRmsd,
    minQuality,
    minGermline,
    maxAda,
    maxDrb1,
    sortColId,
    sortAsc,
    pageSize,
    datasetMode,
  ]);

  const totalPages = useMemo(() => {
    if (pageSize <= 0) return 1;
    return Math.max(1, Math.ceil(filteredSortedVariants.length / pageSize));
  }, [filteredSortedVariants.length, pageSize]);

  const pagedVariants = useMemo(() => {
    if (pageSize <= 0) return filteredSortedVariants;
    const safePage = Math.min(currentPage, totalPages);
    const start = (safePage - 1) * pageSize;
    return filteredSortedVariants.slice(start, start + pageSize);
  }, [filteredSortedVariants, currentPage, totalPages, pageSize]);

  // Pinned baselines (0001 & 0002) are frozen inside sticky <thead>; pagedVariants scroll below in <tbody>

  // All retained rows (baselines + all non-excluded variants, independent of temporary table filters)
  const allRetainedChartRows = useMemo(() => {
    const retainedVars = activeRows.filter(
      (r) => !r.isBaseline && (!isDreamteamActive || !excludedKeys.has(rowKey(r)))
    );
    return [...pinnedBaselines, ...retainedVars];
  }, [activeRows, pinnedBaselines, isDreamteamActive, excludedKeys]);

  // Filtered retained rows (baselines + retained variants matching current table filters)
  const filteredRetainedChartRows = useMemo(() => {
    const retainedVars = filteredSortedVariants.filter(
      (r) => !isDreamteamActive || !excludedKeys.has(rowKey(r))
    );
    return [...pinnedBaselines, ...retainedVars];
  }, [pinnedBaselines, filteredSortedVariants, isDreamteamActive, excludedKeys]);

  // Active chart & KPI cohort (calibrated via Chart Scope Sync toggle)
  const chartRows = useMemo(
    () => (chartsUseFiltered && hasActiveFilters ? filteredRetainedChartRows : allRetainedChartRows),
    [chartsUseFiltered, hasActiveFilters, filteredRetainedChartRows, allRetainedChartRows]
  );

  // Executive KPI Strip (auto-switches Peak DockQ -> Peak AF3 pTM in VHH mode)
  const kpi = useMemo(() => {
    const candidates = chartRows.filter((r) => !r.isBaseline);
    const pool = candidates.length > 0 ? candidates : chartRows;
    const nums = (fn: (r: CandidateRow) => number | null) =>
      pool.map(fn).filter((v): v is number => v !== null && Number.isFinite(v));

    const rmsds = nums((r) => r.AF3_total_CDR_RMSD);
    const dockqs = nums((r) => r.AF3_DockQ);
    const ptms = nums((r) => r.AF3_pTM);
    const plddts = nums((r) => r.AF3_pLDDT);
    const adas = nums((r) => r.Predicted_ADA_Rate);
    const germs = nums((r) => r.Germline_Content);
    const ppls = nums((r) => r.ProGen2_Perplexity);

    return {
      variantCount: candidates.length,
      bestRmsd: rmsds.length ? Math.min(...rmsds) : null,
      bestDockQ: dockqs.length ? Math.max(...dockqs) : null,
      bestPtm: ptms.length ? Math.max(...ptms) : null,
      bestPlddt: plddts.length ? Math.max(...plddts) : null,
      bestAda: adas.length ? Math.min(...adas) : null,
      bestGermline: germs.length ? Math.max(...germs) : null,
      bestPpl: ppls.length ? Math.min(...ppls) : null,
    };
  }, [chartRows]);

  const toggleSort = (colId: string) => {
    const colDef = COL_MAP.get(colId);
    if (!colDef) return;
    if (sortColId === colId) {
      setSortAsc((v) => !v);
    } else {
      setSortColId(colId);
      const lowerIsBetter = [
        'AF3_total_CDR_RMSD',
        'ProGen2_Perplexity',
        'ProGen2_VH_PPL',
        'ProGen2_VL_PPL',
        'Global_DRB1_Score',
        'VH_DRB1_Score',
        'VL_DRB1_Score',
        'Predicted_ADA_Rate(%)',
        'Mut_Count',
        'Mut_No',
        'No',
        'VH_Instability',
        'VL_Instability',
      ].includes(colId);
      setSortAsc(lowerIsBetter || colDef.sortType === 'str');
    }
  };

  const moveDreamteamRow = (row: CandidateRow, direction: -1 | 1) => {
    if (!isDreamteamActive || row.isBaseline) return;
    const activeOrder = sortColId
      ? [...pinnedBaselines, ...filteredSortedVariants]
      : null;
    if (sortColId) setSortColId(null);
    setDreamteamRows((prev) => {
      const baseList = activeOrder
        ? [
            ...activeOrder,
            ...prev.filter((r) => !activeOrder.some((a) => rowKey(a) === rowKey(r))),
          ]
        : [...prev];
      const idx = baseList.findIndex((r) => rowKey(r) === rowKey(row));
      if (idx === -1) return prev;
      const targetIdx = idx + direction;
      if (targetIdx < 0 || targetIdx >= baseList.length) return prev;
      if (baseList[targetIdx].isBaseline) return prev;
      const copy = [...baseList];
      const [moved] = copy.splice(idx, 1);
      copy.splice(targetIdx, 0, moved);
      return copy;
    });
    setHasReordered(true);
  };

  const toggleRowKeep = (row: CandidateRow) => {
    if (row.isBaseline) return;
    const key = rowKey(row);
    setExcludedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // Batch Curation Presets for 92-258+ row tables (0001/0002 always preserved!)
  const keepTopN = (n: number) => {
    const topSlice = filteredSortedVariants.slice(0, n);
    const keepSet = new Set(topSlice.map(rowKey));
    const nextExcluded = new Set<string>();
    for (const r of dreamteamRows) {
      if (!r.isBaseline && !keepSet.has(rowKey(r))) {
        nextExcluded.add(rowKey(r));
      }
    }
    setExcludedKeys(nextExcluded);
    toast.success(
      `Retained Top ${topSlice.length} variants (+ pinned 0001 & 0002 baselines).`
    );
  };

  const excludeGlycoVariants = () => {
    const nextExcluded = new Set(excludedKeys);
    let removedCount = 0;
    for (const r of dreamteamRows) {
      if (r.isBaseline) continue;
      const gH = r.VH_Glyco_Count ?? 0;
      const gL = isVhh ? 0 : (r.VL_Glyco_Count ?? 0);
      if (gH > 0 || gL > 0) {
        const k = rowKey(r);
        if (!nextExcluded.has(k)) {
          nextExcluded.add(k);
          removedCount += 1;
        }
      }
    }
    setExcludedKeys(nextExcluded);
    toast.success(
      removedCount > 0
        ? `Excluded ${removedCount} variant(s) with N-glycosylation risk (Glyco > 0).`
        : 'All retained variants already have zero N-glycosylation sites.'
    );
  };

  const keepOnlyFiltered = () => {
    const allowed = new Set(filteredSortedVariants.map(rowKey));
    const nextExcluded = new Set<string>();
    for (const r of dreamteamRows) {
      if (!r.isBaseline && !allowed.has(rowKey(r))) {
        nextExcluded.add(rowKey(r));
      }
    }
    setExcludedKeys(nextExcluded);
    toast.success(
      `Retained only ${filteredSortedVariants.length} filtered variant(s) (+ pinned 0001 & 0002).`
    );
  };

  const excludeFilteredVariants = () => {
    if (filteredSortedVariants.length === 0) return;
    const nextExcluded = new Set(excludedKeys);
    let newlyExcluded = 0;
    for (const r of filteredSortedVariants) {
      const k = rowKey(r);
      if (!r.isBaseline && !nextExcluded.has(k)) {
        nextExcluded.add(k);
        newlyExcluded += 1;
      }
    }
    setExcludedKeys(nextExcluded);
    toast.success(`Excluded ${newlyExcluded} currently filtered variant(s).`);
  };

  const purgeExcludedRows = () => {
    if (excludedKeys.size === 0) return;
    const removed = excludedKeys.size;
    setDreamteamRows((prev) => prev.filter((r) => r.isBaseline || !excludedKeys.has(rowKey(r))));
    setExcludedKeys(new Set());
    setHasReordered(true);
    toast.success(`Removed ${removed} excluded variant(s) from the working table (0001/0002 preserved).`);
  };

  const resetWorkingTable = () => {
    if (originalDreamteamRows.length === 0) return;
    setDreamteamRows(originalDreamteamRows);
    setExcludedKeys(new Set());
    setHasReordered(false);
    toast.success(`Restored full working table (${originalDreamteamRows.length} rows).`);
  };

  // Effective active radar keys (matches DreamteamChartsPanel default cohort so table buttons stay in sync)
  const effectiveRadarKeys = useMemo(() => {
    const validSet = new Set(chartRows.map(rowKey));
    if (radarKeys && radarKeys.length > 0) {
      const valid = radarKeys.filter((k) => validSet.has(k));
      if (valid.length > 0) return valid;
    }
    const picked: string[] = [];
    const hum = chartRows.find((r) => r.baselineType === 'Humanized_Original');
    if (hum) picked.push(rowKey(hum));
    const topVars = [...chartRows.filter((r) => !r.isBaseline)]
      .sort((a, b) => (a.AF3_total_CDR_RMSD ?? 99) - (b.AF3_total_CDR_RMSD ?? 99))
      .slice(0, 3);
    topVars.forEach((v) => picked.push(rowKey(v)));
    return picked;
  }, [radarKeys, chartRows]);

  // Toggle any row into 6-Axis Radar Comparison (max 5 candidates)
  const toggleRowInRadar = (row: CandidateRow) => {
    const key = rowKey(row);
    const current = effectiveRadarKeys;

    if (current.includes(key)) {
      if (current.length <= 1) {
        toast.info('At least 1 candidate must remain on the radar chart.');
        return;
      }
      setRadarKeys(current.filter((k) => k !== key));
      toast.info(`Removed #${formatShortNo(row)} from Radar comparison.`);
    } else {
      const next = current.length >= 5 ? [...current.slice(1), key] : [...current, key];
      setRadarKeys(next);
      toast.success(`Added #${formatShortNo(row)} to 6-Axis Radar comparison.`);
    }
  };

  const handleDownloadCuratedCsv = () => {
    const rowsToExport = isDreamteamActive
      ? retainedDreamteamRows
      : [...pinnedBaselines, ...filteredSortedVariants];
    if (rowsToExport.length === 0) return;
    const csvText = serializeCuratedCsv(activeHeaders, rowsToExport);
    const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const prefix = remoteContext?.targetPrefix || demoTargetPrefix;
    a.download = isDreamteamActive
      ? `${prefix}_top_dreamteam_report.csv`
      : `${prefix}_dashboard_filtered.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
    toast.success(
      `Downloaded lossless CSV (${rowsToExport.length} rows, exact original ${activeHeaders.length} headers preserved).`
    );
  };

  const triggerDownload = (type: 'docx' | 'dreamteam_csv' | 'fasta') => {
    let url = '';
    const prefix = remoteContext?.targetPrefix || demoTargetPrefix || 'antibody';
    if (remoteContext) {
      const q = new URLSearchParams({ remoteBasePath: settings.remoteBasePath, type });
      url = `/api/jobs/${encodeURIComponent(remoteContext.batchId)}/download/${encodeURIComponent(
        remoteContext.targetPrefix
      )}?${q.toString()}`;
    } else if (isDemoMode) {
      url = `/api/demo/download/${type}?demo=${encodeURIComponent(activeDemoKey)}`;
    } else {
      return;
    }
    const metaMap = {
      docx: {
        fallbackName: `${prefix}_Humanization_Report.docx`,
        label: 'Word 交付报告 (.docx)',
      },
      dreamteam_csv: {
        fallbackName: `${prefix}_top_dreamteam_report.csv`,
        label: 'Dreamteam 终选 CSV',
      },
      fasta: {
        fallbackName: `${prefix}_top_dreamteam_for_synthesis.fasta`,
        label: '基因合成 FASTA',
      },
    };
    const meta = metaMap[type];
    void downloadVerifiedFile(url, meta.fallbackName, meta.label);
  };

  const runRemoteRegenerateWord = async (csvContent: string, fastaContent?: string) => {
    if (!remoteContext) {
      toast.info(
        'Demo Mode: Curated table updated locally with lossless headers. Connect to your remote HPC cluster to regenerate the Word deliverable (.docx).'
      );
      return;
    }
    setRegeneratingWord(true);
    try {
      const res = await fetch(
        `/api/jobs/${encodeURIComponent(remoteContext.batchId)}/regenerate-word/${encodeURIComponent(
          remoteContext.targetPrefix
        )}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            remoteBasePath: settings.remoteBasePath,
            toolchain: settings,
            csvContent,
            fastaContent,
            syncFasta: syncFastaOnRegen && Boolean(fastaContent),
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to regenerate Word report');

      toast.success(`Regenerated Word report (${data.outputDocx}); original finalist table backed up.`);
      await loadRemoteResults();
      await fetchWordPreview();
      setStudioTab('word');
    } catch (err: any) {
      toast.error(err.message || 'Word regeneration failed.');
    } finally {
      setRegeneratingWord(false);
    }
  };

  const handleSaveCuratedAndRegenWord = async () => {
    if (retainedDreamteamRows.length === 0) {
      toast.error('At least 1 candidate row must be retained to generate a Word report.');
      return;
    }
    const csvContent = serializeCuratedCsv(dreamteamHeaders, retainedDreamteamRows);
    const fastaContent = buildSynthesisFasta(retainedDreamteamRows);
    await runRemoteRegenerateWord(csvContent, fastaContent);
  };

  const handleUploadEditedCsv = async (file: File) => {
    try {
      const text = await file.text();
      const parsed = parseResultsCsvWithMeta(text);
      if (parsed.rows.length === 0) {
        toast.error('Uploaded CSV does not contain valid candidate rows.');
        return;
      }
      if (remoteContext) {
        const fastaContent = buildSynthesisFasta(parsed.rows);
        await runRemoteRegenerateWord(text, fastaContent);
      } else {
        const detectedType: AntibodyType = parsed.rows.some((r) => Boolean(r.VL && r.VL.trim()))
          ? 'VHVL'
          : 'VHH';
        setIsDemoMode(false);
        setLoadedAntibodyType(detectedType);
        setSourceLabel(`Local CSV · ${file.name}`);
        setDreamteamRows(parsed.rows);
        setOriginalDreamteamRows(parsed.rows);
        setDashboardRows(parsed.rows);
        setDreamteamHeaders(parsed.headers);
        setAvailableStage3Pdbs([]);
        setReportTxt('');
        setWordDoc(null);
        setWordError(null);
        setHasWordReport(false);
        setPdbPayload(null);
        setPdbError(null);
        setDatasetMode('dreamteam');
        setExcludedKeys(new Set());
        setHideExcluded(false);
        setChartsUseFiltered(false);
        setRadarKeys(null);
        setSelectedRow(null);
        setHasReordered(true);
        setCurrentPage(1);
        setActive3dCandidate(pickDefault3dCandidate(parsed.rows, []));
        toast.success(
          `Loaded edited ${detectedType} CSV (${parsed.rows.length} rows) into Dreamteam Studio. Connect HPC SSH to regenerate the Word report.`
        );
      }
    } catch (err: any) {
      toast.error(`Failed to parse uploaded CSV: ${err.message}`);
    }
  };

  const handleRestoreOriginalDreamteam = async () => {
    if (!remoteContext) return;
    setRestoringOrig(true);
    try {
      const res = await fetch(
        `/api/jobs/${encodeURIComponent(remoteContext.batchId)}/restore-dreamteam/${encodeURIComponent(
          remoteContext.targetPrefix
        )}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ remoteBasePath: settings.remoteBasePath }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to restore original backup');
      toast.success('Restored original finalist dataset (click Save & Regenerate Word to update .docx).');
      await loadRemoteResults();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setRestoringOrig(false);
    }
  };

  const handleExportFasta = (rowsToExport: CandidateRow[], fileLabel: string) => {
    if (rowsToExport.length === 0) return;
    const fasta = buildSynthesisFasta(rowsToExport);
    const blob = new Blob([fasta], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileLabel}.fasta`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
    toast.success(`Exported ${rowsToExport.length} sequence(s) to FASTA.`);
  };

  const copyCandidateFasta = async (r: CandidateRow) => {
    try {
      await navigator.clipboard.writeText(buildSynthesisFasta([r]));
      toast.success('Copied FASTA sequence to clipboard.');
    } catch {
      toast.error('Clipboard write failed.');
    }
  };

  const openIn3D = (row: CandidateRow) => {
    setActive3dCandidate(row);
    setSelectedRow(null);
    setStudioTab('structure3d');
  };

  const active3dMutations = useMemo(
    () =>
      active3dCandidate
        ? extractBackMutations(active3dCandidate, humanizedBaseline, parentalBaseline)
        : [],
    [active3dCandidate, humanizedBaseline, parentalBaseline]
  );

  const parentalDiffSites = useMemo(
    () => extractParentalDiffSites(parentalBaseline, humanizedBaseline),
    [parentalBaseline, humanizedBaseline]
  );

  // Filtered 3D Left Selector Rail (supports Stage 3 PDBs Only filter + search for 258-row tables)
  const rail3dRows = useMemo(() => {
    const q = rail3dSearch.trim().toLowerCase();
    const ordered = [...pinnedBaselines, ...activeRows.filter((r) => !r.isBaseline)];
    return ordered.filter((r) => {
      if (rail3dStage3Only && !hasExactStage3Pdb(r)) return false;
      if (q) {
        const hay = `${r.CleanNo} ${r.No} ${r.Name} K=${r.Mut_Count}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [pinnedBaselines, activeRows, rail3dStage3Only, hasExactStage3Pdb, rail3dSearch]);

  // Publication-grade 3-track 10-aa sequence renderer with Unified Multi-Color CDR Palette (100% synced with 3D Viewer)
  const renderThreeTrackSequence = (
    chainLabel: 'VH' | 'VL',
    candidateSeq: string,
    germlineLabel?: string
  ) => {
    if (!candidateSeq) return null;
    const humSeq = chainLabel === 'VH' ? humanizedBaseline?.VH || '' : humanizedBaseline?.VL || '';
    const parSeq = chainLabel === 'VH' ? parentalBaseline?.VH || '' : parentalBaseline?.VL || '';
    const cdrs = chainLabel === 'VH' ? reportCdrs.vh : reportCdrs.vl;

    const seqLen = candidateSeq.length;
    const cdrPosMap = new Map<number, ReturnType<typeof getCdrColorToken>>();
    const cdrStartMap = new Map<number, { label: string; token: ReturnType<typeof getCdrColorToken> }>();
    cdrs.forEach((c) => {
      const token = getCdrColorToken(chainLabel, c.name);
      cdrStartMap.set(c.start, {
        label: isVhh ? token.vhhShortLabel : token.shortLabel,
        token,
      });
      for (let p = c.start; p <= c.end; p += 1) cdrPosMap.set(p, token);
    });

    const segments = buildDomainSegments(seqLen, cdrs);
    const backMutPositions: number[] = [];
    if (humSeq.length === seqLen) {
      for (let i = 0; i < seqLen; i += 1) {
        if (candidateSeq[i] !== humSeq[i]) backMutPositions.push(i + 1);
      }
    }
    const backMutSet = new Set(backMutPositions);

    const rowSize = 40;
    const blockSize = 10;
    const rowStarts: number[] = [];
    for (let s = 0; s < seqLen; s += rowSize) rowStarts.push(s);

    const displayChainTitle = chainLabel === 'VH' && isVhh ? 'VHH' : chainLabel;
    const frTok = getFrColorToken(chainLabel);

    return (
      <div className="border border-slate-200 rounded-xl overflow-hidden bg-white">
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-baseline gap-2">
            <h4 className="text-xs font-semibold font-mono text-slate-900">
              {displayChainTitle} Chain ({seqLen} aa)
            </h4>
            {germlineLabel && (
              <span className="text-[11px] font-mono text-slate-500">{germlineLabel}</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums">
            <span
              style={{
                backgroundColor: frTok.bgHex,
                color: frTok.textHex,
                borderColor: frTok.borderHex,
              }}
              className="px-1.5 py-0.5 rounded border font-semibold text-[10px]"
            >
              {displayChainTitle}-FR
            </span>
            {cdrs.map((c) => {
              const tok = getCdrColorToken(chainLabel, c.name);
              return (
                <span
                  key={c.name}
                  style={{
                    backgroundColor: tok.bgHex,
                    color: tok.textHex,
                    borderColor: tok.borderHex,
                  }}
                  className="px-1.5 py-0.5 rounded border font-semibold text-[10px]"
                >
                  {isVhh ? tok.vhhShortLabel : tok.shortLabel} {c.start}–{c.end}
                </span>
              );
            })}
            {backMutPositions.length > 0 && (
              <span className="text-emerald-700 font-semibold">
                {backMutPositions.length} back-mut(s)
              </span>
            )}
          </div>
        </div>

        {/* Unified Multi-Color Domain Architecture Bar */}
        {segments.length > 0 && (
          <div className="px-4 py-2.5 border-b border-slate-100 space-y-1">
            <div className="h-5 w-full rounded overflow-hidden flex border border-slate-200">
              {segments.map((seg) => {
                const widthPct = ((seg.end - seg.start + 1) / seqLen) * 100;
                const tok = seg.isCdr ? getCdrColorToken(chainLabel, seg.label) : null;
                return (
                  <div
                    key={`${seg.label}_${seg.start}`}
                    style={{
                      width: `${widthPct}%`,
                      ...(tok
                        ? {
                            backgroundColor: tok.bgHex,
                            color: tok.textHex,
                            borderLeft: `1px solid ${tok.borderHex}`,
                            borderRight: `1px solid ${tok.borderHex}`,
                          }
                        : {
                            backgroundColor: frTok.bgHex,
                            color: frTok.textHex,
                            borderRight: `1px solid ${frTok.borderHex}`,
                          }),
                    }}
                    title={`${seg.label}: ${seg.start}–${seg.end}`}
                    className={`h-full flex items-center justify-center text-[9px] font-mono overflow-hidden whitespace-nowrap ${
                      seg.isCdr ? 'font-bold' : 'font-semibold'
                    }`}
                  >
                    {widthPct >= 7 ? seg.label : ''}
                  </div>
                );
              })}
            </div>
            {backMutPositions.length > 0 && (
              <div className="relative h-2 w-full">
                {backMutPositions.map((pos) => (
                  <span
                    key={pos}
                    style={{ left: `${((pos - 0.5) / seqLen) * 100}%` }}
                    title={`Back-mutation #${pos}: ${humSeq[pos - 1]}→${candidateSeq[pos - 1]}`}
                    className="absolute top-0 w-[3px] h-2 bg-emerald-600 -translate-x-1/2 rounded-full"
                  />
                ))}
              </div>
            )}
          </div>
        )}

        <div className="p-4 overflow-x-auto">
          <div className="space-y-4 min-w-max">
            {rowStarts.map((rowStart) => {
              const rowEnd = Math.min(seqLen, rowStart + rowSize);
              const blocks: number[][] = [];
              for (let bStart = rowStart; bStart < rowEnd; bStart += blockSize) {
                const bEnd = Math.min(rowEnd, bStart + blockSize);
                blocks.push(Array.from({ length: bEnd - bStart }, (_, k) => bStart + k + 1));
              }

              return (
                <div
                  key={rowStart}
                  className="font-mono text-[12px] leading-5 pb-3 border-b border-slate-100 last:border-b-0 last:pb-0"
                >
                  <div className="flex items-end mb-1">
                    <span className="w-16 shrink-0 pr-2 text-right text-[10px] text-slate-400 tabular-nums">
                      {rowStart + 1}–{rowEnd}
                    </span>
                    <div className="flex gap-3">
                      {blocks.map((blockPositions, bIdx) => (
                        <div key={bIdx} className="flex flex-col">
                          <div className="flex justify-end text-[10px] text-slate-400 tabular-nums leading-none mb-0.5">
                            <span>{blockPositions[blockPositions.length - 1]}</span>
                          </div>
                          {cdrs.length > 0 && (
                            <div className="flex h-3.5 items-end">
                              {blockPositions.map((pos) => {
                                const cdrTok = cdrPosMap.get(pos);
                                const startMeta = cdrStartMap.get(pos);
                                return (
                                  <span
                                    key={pos}
                                    style={
                                      cdrTok
                                        ? { borderBottom: `2px solid ${cdrTok.hex}` }
                                        : undefined
                                    }
                                    className="w-[15px] relative inline-block h-full"
                                  >
                                    {startMeta && (
                                      <span
                                        style={{ color: startMeta.token.textHex }}
                                        className="absolute left-0 bottom-0.5 text-[9px] font-sans font-bold whitespace-nowrap leading-none"
                                      >
                                        {startMeta.label}
                                      </span>
                                    )}
                                  </span>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center">
                    <span className="w-16 shrink-0 pr-2 text-right text-[11px] font-sans font-semibold text-slate-800">
                      Variant
                    </span>
                    <div className="flex gap-3">
                      {blocks.map((blockPositions, bIdx) => (
                        <div key={bIdx} className="flex">
                          {blockPositions.map((pos) => {
                            const ch = candidateSeq[pos - 1] || '-';
                            const cdrTok = cdrPosMap.get(pos);
                            const isMut = backMutSet.has(pos);
                            return (
                              <span
                                key={pos}
                                style={
                                  !isMut && cdrTok
                                    ? { backgroundColor: cdrTok.bgHex, color: cdrTok.textHex }
                                    : !isMut
                                      ? { backgroundColor: frTok.subtleBgHex, color: frTok.textHex }
                                      : isMut && cdrTok
                                        ? { boxShadow: `inset 0 0 0 1.5px ${cdrTok.hex}` }
                                        : undefined
                                }
                                title={
                                  isMut
                                    ? `Pos ${pos} Back-Mutation: ${humSeq[pos - 1]} → ${ch}`
                                    : cdrTok
                                      ? `Pos ${pos} (${isVhh ? cdrTok.vhhShortLabel : cdrTok.shortLabel})`
                                      : `Pos ${pos} (${displayChainTitle}-FR)`
                                }
                                className={`w-[15px] h-[20px] inline-flex items-center justify-center rounded-[2px] ${
                                  isMut
                                    ? 'bg-emerald-600 text-white font-bold'
                                    : cdrTok
                                      ? 'font-bold'
                                      : 'font-medium'
                                }`}
                              >
                                {ch}
                              </span>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  </div>

                  {humSeq.length === seqLen && (
                    <div className="flex items-center">
                      <span className="w-16 shrink-0 pr-2 text-right text-[11px] font-sans text-slate-500">
                        0002 Hum
                      </span>
                      <div className="flex gap-3">
                        {blocks.map((blockPositions, bIdx) => (
                          <div key={bIdx} className="flex">
                            {blockPositions.map((pos) => {
                              const ch = humSeq[pos - 1];
                              const same = ch === candidateSeq[pos - 1];
                              const cdrTok = cdrPosMap.get(pos);
                              return (
                                <span
                                  key={pos}
                                  style={!same && cdrTok ? { color: cdrTok.textHex } : undefined}
                                  className={`w-[15px] h-[18px] inline-flex items-center justify-center ${
                                    same
                                      ? 'text-slate-300'
                                      : cdrTok
                                        ? 'font-semibold'
                                        : 'text-amber-700 font-semibold'
                                  }`}
                                >
                                  {same ? '·' : ch}
                                </span>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {parSeq.length === seqLen && (
                    <div className="flex items-center">
                      <span className="w-16 shrink-0 pr-2 text-right text-[11px] font-sans text-slate-400">
                        0001 Par
                      </span>
                      <div className="flex gap-3">
                        {blocks.map((blockPositions, bIdx) => (
                          <div key={bIdx} className="flex">
                            {blockPositions.map((pos) => {
                              const ch = parSeq[pos - 1];
                              const same = ch === candidateSeq[pos - 1];
                              const cdrTok = cdrPosMap.get(pos);
                              return (
                                <span
                                  key={pos}
                                  style={!same && cdrTok ? { color: cdrTok.textHex } : undefined}
                                  className={`w-[15px] h-[18px] inline-flex items-center justify-center ${
                                    same
                                      ? 'text-slate-300'
                                      : cdrTok
                                        ? 'font-semibold'
                                        : 'text-slate-500'
                                  }`}
                                >
                                  {same ? '·' : ch}
                                </span>
                              );
                            })}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  const hasUnsavedCuration = excludedKeys.size > 0 || hasReordered;

  return (
    <div className="space-y-6">
      {/* Header & Remote / Dual Real Demo Data Source Bar */}
      <div className="tech-card tech-accent-bar rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-mono tracking-[0.14em] bg-gradient-to-r from-blue-700 to-cyan-600 bg-clip-text text-transparent font-bold">
              DREAMTEAM ANALYTICS · FINALIST COHORT
            </p>
            {activeRows.length > 0 && (
              <span
                className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded border ${
                  isVhh
                    ? 'bg-cyan-50 border-cyan-300 text-cyan-900'
                    : 'bg-blue-50 border-blue-300 text-blue-900'
                }`}
              >
                {isVhh ? 'VHH Single-Domain' : 'VHVL Dual-Chain'}
              </span>
            )}
          </div>
          <h1 className="text-2xl font-extrabold text-slate-950 tracking-tight mt-1">
            Antibody Humanization Analytics
          </h1>
          <p className="text-[13px] text-slate-600 font-mono mt-1">
            {sourceLabel
              ? `Dataset: ${sourceLabel}`
              : 'Open a completed HPC target from Monitor or load an AlphaFold3 reference dataset (VHVL / VHH).'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {dreamteamRows.length > 0 && dashboardRows.length > 0 && (
            <div className="inline-flex items-center gap-1.5">
              <div className="inline-flex p-0.5 bg-slate-100 rounded-lg border border-slate-200">
                <button
                  type="button"
                  onClick={() => setDatasetMode('dreamteam')}
                  className={`px-3 py-1.5 text-[13px] font-semibold rounded-md cursor-pointer whitespace-nowrap shrink-0 ${
                    datasetMode === 'dreamteam'
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-950'
                  }`}
                >
                  Dreamteam ({dreamteamRows.length})
                </button>
                <button
                  type="button"
                  onClick={() => setDatasetMode('dashboard')}
                  className={`px-3 py-1.5 text-[13px] font-semibold rounded-md cursor-pointer whitespace-nowrap shrink-0 ${
                    datasetMode === 'dashboard'
                      ? 'bg-white text-blue-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-950'
                  }`}
                >
                  Full Pool ({dashboardRows.length})
                </button>
              </div>
              <InfoTooltip
                title="数据集视角切换 (Dreamteam vs. Full Pool)"
                meaning="Dreamteam 为最终精选的交付候选集合，支持勾选删减、排序并直接重跑 Word 交付报告；Full Pool 为全量精修评估池，用于宏观分布对照。"
              />
            </div>
          )}

          {reportTxt && (
            <div className="inline-flex items-center gap-1">
              <button
                type="button"
                onClick={() => setShowReportModal(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-[13px] font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              >
                <FileSpreadsheet className="w-4 h-4" />
                CDR Boundaries
              </button>
              <InfoTooltip
                title="Kabat CDR 边界报告 (CDR Boundaries)"
                meaning="查看后端抗体编号引擎解析得到的精确 VH/VL CDR1–3 起止位点与序列，3D 结构着环、热图分环与序列比对均严格以此为唯一基准。"
              />
            </div>
          )}

          {onOpenHelp && (
            <button
              type="button"
              onClick={() => onOpenHelp('analytics')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-[13px] font-semibold text-blue-700 bg-blue-50/80 border border-blue-200 hover:bg-blue-100 rounded-lg whitespace-nowrap shrink-0 cursor-pointer"
              title="Open detailed Help Glossary for all 7 charts, axes, metrics, and 3D controls"
            >
              <BookOpen className="w-4 h-4" />
              Charts &amp; Metrics Guide
            </button>
          )}

          {/* Dual Reference Demo Target Switcher (VHVL mAb-01 | VHH Nb-01) */}
          <div className="inline-flex p-0.5 bg-slate-100 rounded-xl border border-slate-200 gap-0.5">
            <button
              type="button"
              disabled={loading}
              onClick={() => loadDemoTarget('vhvl')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer transition-all ${
                isDemoMode && activeDemoKey === 'vhvl'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-white hover:text-slate-950'
              }`}
            >
              <FlaskConical className="w-3.5 h-3.5" />
              VHVL Demo (mAb-01)
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={() => loadDemoTarget('vhh')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer transition-all ${
                isDemoMode && activeDemoKey === 'vhh'
                  ? 'bg-cyan-600 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-white hover:text-slate-950'
              }`}
            >
              <FlaskConical className="w-3.5 h-3.5" />
              VHH Demo (Nb-01)
            </button>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="tech-card rounded-2xl p-14 flex items-center justify-center gap-2.5 text-sm text-slate-600">
          <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
          <span className="font-mono">Loading finalist dataset and AlphaFold3 structural index...</span>
        </div>
      ) : activeRows.length === 0 ? (
        <div className="tech-card rounded-2xl p-12 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-blue-50 border border-blue-200 text-blue-700 mx-auto flex items-center justify-center">
            <FlaskConical className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-lg font-extrabold text-slate-950">
              Connect Remote HPC Results or Explore Dual Reference Datasets
            </h2>
            <p className="text-sm text-slate-600 max-w-2xl mx-auto leading-relaxed">
              Open any completed target from <strong className="text-slate-900">Monitor</strong> over SSH to stream
              finalist analytics, AlphaFold3 PDB coordinates, and the Word deliverable — or inspect either real production dataset below.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => loadDemoTarget('vhvl')}
              className="tech-glow-btn inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white rounded-xl cursor-pointer"
            >
              <FlaskConical className="w-4 h-4" />
              Load VHVL Demo (Demo_mAb01 · 258 rows)
            </button>
            <button
              type="button"
              onClick={() => loadDemoTarget('vhh')}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-cyan-900 bg-cyan-50 border border-cyan-300 hover:bg-cyan-100 rounded-xl cursor-pointer"
            >
              <FlaskConical className="w-4 h-4" />
              Load VHH Demo (Demo_Nb01 · 92 rows)
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Executive KPI Strip (Strictly Final AF3_* + Clinical Metrics, synced with Chart Scope) */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {[
              {
                label: 'Best AF3 CDR RMSD',
                tipTitle: '最优 CDR 全原子 RMSD (AF3_total_CDR_RMSD)',
                tipMeaning: 'AlphaFold3 最终精修预测结构相对 0001 母本的 CDR 全原子均方根偏差（Å，越低越保真）。',
                tipRec: '推荐 ≤0.80 Å（VHVL）或 ≤1.00 Å（VHH），代表抗原结合环空间构象高度保留。',
                value: kpi.bestRmsd !== null ? `${kpi.bestRmsd.toFixed(3)}` : '—',
                unit: 'Å',
                delta:
                  kpi.bestRmsd !== null &&
                  humanizedBaseline?.AF3_total_CDR_RMSD !== null &&
                  humanizedBaseline?.AF3_total_CDR_RMSD !== undefined
                    ? `vs 0002 ${fmtSignedDelta(kpi.bestRmsd - humanizedBaseline.AF3_total_CDR_RMSD, 2, ' Å')}`
                    : `${kpi.variantCount} variants`,
              },
              isVhh
                ? {
                    label: 'Peak AF3 pTM',
                    tipTitle: '最高全局折叠质量分 (AF3_pTM)',
                    tipMeaning: 'VHH 单域抗体无 VH/VL 界面，采用 AlphaFold3 全局折叠拓扑置信度 pTM（0–1，越高越稳健）。',
                    tipRec: '通常 ≥0.85 表示纳米抗体单域骨架折叠高度稳定。',
                    value: kpi.bestPtm !== null ? kpi.bestPtm.toFixed(3) : '—',
                    unit: '',
                    delta:
                      parentalBaseline?.AF3_pTM !== null && parentalBaseline?.AF3_pTM !== undefined
                        ? `0001 Par ${parentalBaseline.AF3_pTM.toFixed(3)}`
                        : 'Global fold score',
                  }
                : {
                    label: 'Peak AF3 DockQ',
                    tipTitle: '最高界面配对质量分 (AF3_DockQ)',
                    tipMeaning: 'AlphaFold3 精修预测的 VH/VL 链间界面配对质量分（0–1，越高表示双链相对取向越贴合 0001 母本）。',
                    tipRec: '推荐 ≥0.90，确保轻重链配对夹角未发生漂移。',
                    value: kpi.bestDockQ !== null ? kpi.bestDockQ.toFixed(3) : '—',
                    unit: '',
                    delta:
                      kpi.bestDockQ !== null &&
                      humanizedBaseline?.AF3_DockQ !== null &&
                      humanizedBaseline?.AF3_DockQ !== undefined
                        ? `vs 0002 ${fmtSignedDelta(kpi.bestDockQ - humanizedBaseline.AF3_DockQ, 3)}`
                        : 'Interface score',
                  },
              {
                label: 'Peak AF3 pLDDT',
                tipTitle: '最高局部原子置信度 (AF3_pLDDT)',
                tipMeaning: 'AlphaFold3 预测残基级原子坐标置信度（0–100，越高代表局部结构越可靠）。',
                tipRec: '≥90 属于极高置信度结构预测。',
                value: kpi.bestPlddt !== null ? kpi.bestPlddt.toFixed(2) : '—',
                unit: '',
                delta:
                  parentalBaseline?.AF3_pLDDT !== null && parentalBaseline?.AF3_pLDDT !== undefined
                    ? `0001 Par ${parentalBaseline.AF3_pLDDT.toFixed(2)}`
                    : 'Structure conf.',
              },
              {
                label: 'Top Germline',
                tipTitle: '最高人源种系同源率 (Total Germline Identity %)',
                tipMeaning: 'BioPhi OASIS 计算的与人类天然抗体种系基因序列一致性百分比（越高人源化越彻底）。',
                tipRec: '在满足低 CDR RMSD 前提下越高越好（VHVL 常 ≥82%，VHH 常 ≥75%）。',
                value: kpi.bestGermline !== null ? `${kpi.bestGermline.toFixed(1)}` : '—',
                unit: '%',
                delta:
                  kpi.bestGermline !== null &&
                  parentalBaseline?.Germline_Content !== null &&
                  parentalBaseline?.Germline_Content !== undefined
                    ? `vs 0001 ${fmtSignedDelta(kpi.bestGermline - parentalBaseline.Germline_Content, 1, '%')}`
                    : 'Humanness',
              },
              {
                label: 'Lowest ADA Risk',
                tipTitle: '最低临床预测 ADA 发生率 (Predicted_ADA_Rate%)',
                tipMeaning: '基于 NetMHCIIpan HLA-DRB1 表位负荷拟合预测的临床抗药抗体（ADA）阳性率（越低越安全）。',
                tipRec: '推荐处于低风险区间（通常 ≤12% 且不劣于 0002 基线）。',
                value: kpi.bestAda !== null ? `${kpi.bestAda.toFixed(2)}` : '—',
                unit: '%',
                delta:
                  kpi.bestAda !== null &&
                  parentalBaseline?.Predicted_ADA_Rate !== null &&
                  parentalBaseline?.Predicted_ADA_Rate !== undefined
                    ? `vs 0001 ${fmtSignedDelta(kpi.bestAda - parentalBaseline.Predicted_ADA_Rate, 1, '%')}`
                    : 'NetMHCIIpan',
              },
              {
                label: 'Best ProGen2 PPL',
                tipTitle: '最优蛋白语言模型困惑度 (ProGen2_Perplexity)',
                tipMeaning: 'ProGen2 大语言模型对抗体序列自然进化合理性的打分（越低越接近天然高表达抗体）。',
                tipRec: '用于排除高表达风险或非天然骨架突变组合。',
                value: kpi.bestPpl !== null ? kpi.bestPpl.toFixed(2) : '—',
                unit: '',
                delta:
                  parentalBaseline?.ProGen2_Perplexity !== null &&
                  parentalBaseline?.ProGen2_Perplexity !== undefined
                    ? `0001 Par ${parentalBaseline.ProGen2_Perplexity.toFixed(2)}`
                    : 'Lower = natural',
              },
            ].map((item) => (
              <div
                key={item.label}
                className="tech-card rounded-xl px-4 py-3 flex flex-col justify-between"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-mono uppercase tracking-wider text-slate-500 font-semibold truncate">
                    {item.label}
                  </span>
                  <InfoTooltip
                    title={item.tipTitle}
                    meaning={item.tipMeaning}
                    recommended={item.tipRec}
                  />
                </div>
                <div className="mt-1.5 flex items-baseline font-mono tabular-nums">
                  <span className="text-2xl font-extrabold text-slate-950">{item.value}</span>
                  {item.unit && (
                    <span className="text-xs font-semibold text-slate-500 ml-1">{item.unit}</span>
                  )}
                </div>
                <span className="mt-1 text-[11px] font-mono text-emerald-700 font-semibold tabular-nums">
                  {item.delta}
                </span>
              </div>
            ))}
          </div>

          {/* 3-Tab Studio Mode Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div className="inline-flex items-center gap-2">
              <div className="inline-flex p-1 bg-white border border-slate-200 rounded-xl shadow-2xs gap-1">
                <button
                  type="button"
                  onClick={() => setStudioTab('cockpit')}
                  className={`inline-flex items-center gap-2 px-4 py-2 text-[13px] font-bold rounded-lg transition-all cursor-pointer ${
                    studioTab === 'cockpit'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-950'
                  }`}
                >
                  <LayoutDashboard className="w-4 h-4" />
                  Overview &amp; Candidate Table
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!active3dCandidate && activeRows.length > 0) {
                      setActive3dCandidate(pickDefault3dCandidate(activeRows, availableStage3Pdbs));
                    }
                    setStudioTab('structure3d');
                  }}
                  className={`inline-flex items-center gap-2 px-4 py-2 text-[13px] font-bold rounded-lg transition-all cursor-pointer ${
                    studioTab === 'structure3d'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-950'
                  }`}
                >
                  <Box className="w-4 h-4" />
                  3D Structural Superposition
                </button>
                <button
                  type="button"
                  onClick={() => setStudioTab('word')}
                  className={`inline-flex items-center gap-2 px-4 py-2 text-[13px] font-bold rounded-lg transition-all cursor-pointer ${
                    studioTab === 'word'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'text-slate-700 hover:bg-slate-100 hover:text-slate-950'
                  }`}
                >
                  <FileText className="w-4 h-4" />
                  Word Report (.docx)
                </button>
              </div>
              <InfoTooltip
                title="三大分析工作台标签 (Analytics Studio Tabs)"
                meaning="① Overview & Candidate Table：7 张多维分析图表 + 可筛选排序精编的 43 列候选总表；② 3D Structural Superposition：AlphaFold3 结构与 0001 母本的原子级 3D 叠合检视；③ Word Report (.docx)：交付级 Word 报告在线流式审阅与本地 .docx 打开。"
              />
            </div>

            {hasWordReport && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => triggerDownload('fasta')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Synthesis FASTA
                </button>
                <button
                  type="button"
                  onClick={() => triggerDownload('docx')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded-lg cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  Download Word (.docx)
                </button>
              </div>
            )}
          </div>

          {/* ==================== TAB 1: DECISION COCKPIT & PINNED CURATABLE TABLE ==================== */}
          {studioTab === 'cockpit' && (
            <div className="space-y-6">
              {/* Scientific Charts Panel */}
              <DreamteamChartsPanel
                datasetKey={sourceLabel}
                rows={chartRows}
                selectedRow={selectedRow}
                isVhh={isVhh}
                radarKeys={radarKeys}
                onChangeRadarKeys={setRadarKeys}
                onToggleRadar={toggleRowInRadar}
                activeKFilter={kFilter}
                onClearKFilter={() => setKFilter('ALL')}
                chartsUseFiltered={chartsUseFiltered}
                hasActiveFilters={hasActiveFilters}
                totalRetainedCount={allRetainedChartRows.length}
                filteredCount={filteredRetainedChartRows.length}
                onToggleChartsScope={setChartsUseFiltered}
                onFilterK={(k) => {
                  const nextK = kFilter === String(k) ? 'ALL' : String(k);
                  setKFilter(nextK);
                  if (nextK === 'ALL') {
                    toast.info('Cleared Back-Mutation K filter in candidate table.');
                  } else {
                    toast.info(`Filtered candidate table to Back-Mutations K = ${k}.`);
                    window.setTimeout(() => {
                      document
                        .getElementById('analytics-candidate-table')
                        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    }, 80);
                  }
                }}
                onSelectRow={(r) => setSelectedRow(r)}
                onOpen3D={openIn3D}
              />

              {/* Candidate Selection & Report Export Action Bar */}
              {isDreamteamActive && (
                <div className="tech-card rounded-2xl p-5 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-[14px]">
                        <span className="font-bold text-slate-950">
                          Candidate Selection &amp; Report Export
                        </span>
                        <InfoTooltip
                          title="候选分子精编筛选与 Word 报告导出"
                          meaning="对终选候选表进行多指标筛选、逐行删减/剔除与排序；0001 (母本) 与 0002 (原始人源化) 永久置顶锁定，保障报告中的三方基线对比一致。"
                          method="支持直接按 AF3 RMSD、DockQ/pLDDT、Germline、ADA、DRB1 与糖基化阈值过滤，并支持一键保留 Top 10/Top 20、剔除筛选行、彻底删除已剔除行或上传外部编辑的 CSV。"
                          recommended="推荐先用下方阈值过滤器筛选出高保真低风险子集，按 AF3 CDR RMSD 排序后点击 Keep Top 10 / Keep Top 20，再检查 3D 侧链后导出 CSV 或重新生成 Word 报告。"
                        />
                        <span className="font-mono text-xs text-slate-700 tabular-nums">
                          · Retained <strong className="text-blue-700">{retainedVariantCount}</strong>/{totalDreamteamVariantCount} variants
                          {baselineCount > 0 ? ` + ${baselineCount} pinned` : ''}
                          {excludedKeys.size > 0 && (
                            <span className="text-amber-700 font-semibold"> ({excludedKeys.size} excluded)</span>
                          )}
                        </span>
                      </div>
                      <p className="text-xs font-mono text-slate-500">
                        0001 Parental &amp; 0002 Humanized baselines remain pinned at rows #1–#2 for report alignment
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleDownloadCuratedCsv}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Download Curated CSV
                      </button>

                      <button
                        type="button"
                        disabled={regeneratingWord}
                        onClick={() => uploadCuratedCsvRef.current?.click()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        Upload Edited CSV
                      </button>
                      <input
                        ref={uploadCuratedCsvRef}
                        type="file"
                        accept=".csv"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleUploadEditedCsv(f);
                          e.target.value = '';
                        }}
                      />

                      {remoteContext && hasOrigBackup && (
                        <button
                          type="button"
                          disabled={restoringOrig}
                          onClick={handleRestoreOriginalDreamteam}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-300 hover:bg-amber-100 rounded-lg whitespace-nowrap cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className={`w-3.5 h-3.5 ${restoringOrig ? 'animate-spin' : ''}`} />
                          Restore Original
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={regeneratingWord || retainedDreamteamRows.length === 0}
                        onClick={handleSaveCuratedAndRegenWord}
                        className="tech-glow-btn inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-white rounded-lg whitespace-nowrap cursor-pointer disabled:opacity-50"
                      >
                        {regeneratingWord ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Sparkles className="w-3.5 h-3.5" />
                        )}
                        {regeneratingWord
                          ? 'Regenerating Word...'
                          : remoteContext
                            ? 'Save & Regenerate Word'
                            : 'Apply Selection & Rebuild Word'}
                      </button>
                    </div>
                  </div>

                  {/* Quick Batch Curation Presets (Top 10 / Top 20 / Exclude Glyco > 0 / Filtered) */}
                  <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={syncFastaOnRegen}
                          onChange={(e) => setSyncFastaOnRegen(e.target.checked)}
                          className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        />
                        Sync Synthesis FASTA
                      </label>
                      <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={hideExcluded}
                          onChange={(e) => setHideExcluded(e.target.checked)}
                          className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        />
                        Hide unchecked rows
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-500 mr-0.5">
                        Batch Actions:
                        <InfoTooltip
                          title="批量候选精编操作 (Batch Actions)"
                          meaning="Keep Top 10 / Top 20：按当前排序与筛选结果仅保留前 10/20 名分子（0001/0002 自动锁定保留）；Keep Filtered / Exclude Filtered：仅保留或批量剔除当前筛选命中的分子；Exclude Glyco > 0：一键剔除含 N-糖基化风险位点分子；Delete Excluded：彻底移除已勾选剔除行（可 Reset Table 撤销）；Export FASTA：导出当前保留序列供基因合成。"
                        />
                      </span>
                      <button
                        type="button"
                        onClick={() => keepTopN(10)}
                        className="px-2.5 py-1 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md cursor-pointer"
                        title="Keep pinned 0001/0002 + top 10 variants in current sorted/filtered order"
                      >
                        Keep Top 10
                      </button>
                      <button
                        type="button"
                        onClick={() => keepTopN(20)}
                        className="px-2.5 py-1 text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md cursor-pointer"
                        title="Keep pinned 0001/0002 + top 20 variants in current sorted/filtered order"
                      >
                        Keep Top 20
                      </button>
                      <button
                        type="button"
                        onClick={keepOnlyFiltered}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-200 hover:bg-slate-200 rounded-md cursor-pointer"
                        title="Keep only variants matching active filters (+ pinned 0001/0002)"
                      >
                        <CheckSquare className="w-3.5 h-3.5" />
                        Keep Filtered
                      </button>
                      <button
                        type="button"
                        onClick={excludeFilteredVariants}
                        disabled={filteredSortedVariants.length === 0}
                        className="px-2.5 py-1 text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200 hover:bg-amber-100 rounded-md cursor-pointer disabled:opacity-40"
                        title="Exclude all variants currently matching the table filter"
                      >
                        Exclude Filtered
                      </button>
                      <button
                        type="button"
                        onClick={excludeGlycoVariants}
                        className="px-2.5 py-1 text-xs font-semibold text-rose-800 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-md cursor-pointer"
                        title="Exclude all variants with VH or VL N-glycosylation count > 0"
                      >
                        Exclude Glyco &gt; 0
                      </button>
                      {excludedKeys.size > 0 && (
                        <>
                          <button
                            type="button"
                            onClick={purgeExcludedRows}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-white bg-rose-600 border border-rose-600 hover:bg-rose-700 rounded-md cursor-pointer"
                            title="Permanently remove all excluded rows from the current working table (reversible via Reset Table)"
                          >
                            <Trash2 className="w-3 h-3" />
                            Delete Excluded ({excludedKeys.size})
                          </button>
                          <button
                            type="button"
                            onClick={() => setExcludedKeys(new Set())}
                            className="px-2.5 py-1 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-md cursor-pointer"
                          >
                            Restore Excluded
                          </button>
                        </>
                      )}
                      {hasPurgedRows && (
                        <button
                          type="button"
                          onClick={resetWorkingTable}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-slate-800 bg-amber-50 border border-amber-300 hover:bg-amber-100 rounded-md cursor-pointer"
                          title="Restore all deleted rows back into the working table"
                        >
                          <Undo2 className="w-3 h-3" />
                          Reset Table ({originalDreamteamRows.length})
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          handleExportFasta(
                            retainedDreamteamRows,
                            `${remoteContext?.targetPrefix || demoTargetPrefix}_curated_synthesis`
                          )
                        }
                        className="px-2.5 py-1 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                      >
                        Export FASTA
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Filter Bar + Modality-Aware Column Switcher + Pinned Data Table */}
              <div id="analytics-candidate-table" className="scroll-mt-20 tech-card rounded-2xl overflow-hidden">
                <div className="p-4 bg-slate-50/90 border-b border-slate-200 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(Object.keys(COLUMN_GROUP_DEFS) as ColumnGroup[]).map((gKey) => {
                        const count = getGroupColumns(gKey).length;
                        return (
                          <button
                            key={gKey}
                            type="button"
                            onClick={() => setColumnGroup(gKey)}
                            className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                              columnGroup === gKey
                                ? 'bg-blue-600 border-blue-600 text-white shadow-2xs'
                                : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                            }`}
                          >
                            {COLUMN_GROUP_DEFS[gKey].baseLabel} ({count})
                          </button>
                        );
                      })}
                      <InfoTooltip
                        title="候选表指标列分组 (Column Groups)"
                        meaning="Core Decision：核心决策 10+ 关键列（RMSD/DockQ/Germline/ADA/DRB1/ProGen2）；AF3 & Naturalness：完整 AF3 6 环 RMSD、pTM/ipTM 与 ProGen2 困惑度；Immuno & Germline：VH/VL 免疫原性表位与人源 V/J 基因；PhysChem：分子量、等电点 pI、GRAVY、不稳定指数与糖基化；All Columns：展开全部原始 CSV 字段。"
                      />
                    </div>

                    <div className="flex items-center gap-2">
                      {sortColId && (
                        <button
                          type="button"
                          onClick={() => setSortColId(null)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-mono font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-md cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          Reset to CSV Order
                        </button>
                      )}
                      <span className="text-[11px] font-mono text-slate-500">
                        Click column &ldquo;?&rdquo; for parameter definitions
                      </span>
                    </div>
                  </div>

                  {/* Multi-Criteria Structural, Humanness & Immunogenicity Filter Bar */}
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <div className="relative flex-1 min-w-[190px] max-w-[240px]">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search Name, ID, V-Gene..."
                        className="w-full pl-8 pr-3 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                      />
                    </div>

                    <div className="inline-flex items-center gap-1.5">
                      <Filter className="w-3.5 h-3.5 text-slate-400" />
                      <select
                        value={kFilter}
                        onChange={(e) => setKFilter(e.target.value)}
                        className="px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-800 focus:outline-none focus:border-blue-500"
                      >
                        <option value="ALL">All K</option>
                        <option value="BASELINE">Baselines Only</option>
                        {kValues.map((k) => (
                          <option key={k} value={String(k)}>
                            K = {k}
                          </option>
                        ))}
                      </select>
                    </div>

                    <input
                      type="number"
                      step="0.05"
                      value={maxRmsd}
                      onChange={(e) => setMaxRmsd(e.target.value)}
                      placeholder="AF3 RMSD ≤ Å"
                      title="Filter by AF3_total_CDR_RMSD ≤ value (Å)"
                      className="w-[116px] px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                    />

                    <input
                      type="number"
                      step={isVhh ? '0.5' : '0.01'}
                      value={minQuality}
                      onChange={(e) => setMinQuality(e.target.value)}
                      placeholder={isVhh ? 'pLDDT ≥' : 'DockQ ≥'}
                      title={
                        isVhh
                          ? 'Filter by AF3_pLDDT ≥ value'
                          : 'Filter by AF3_DockQ ≥ value (0–1)'
                      }
                      className="w-[96px] px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                    />

                    <input
                      type="number"
                      step="1"
                      value={minGermline}
                      onChange={(e) => setMinGermline(e.target.value)}
                      placeholder="Germ ≥ %"
                      title="Filter by Total Germline Identity (%) ≥ value"
                      className="w-[96px] px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                    />

                    <input
                      type="number"
                      step="0.5"
                      value={maxAda}
                      onChange={(e) => setMaxAda(e.target.value)}
                      placeholder="ADA ≤ %"
                      title="Filter by Predicted_ADA_Rate(%) ≤ value"
                      className="w-[92px] px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                    />

                    <input
                      type="number"
                      step="5"
                      value={maxDrb1}
                      onChange={(e) => setMaxDrb1(e.target.value)}
                      placeholder="DRB1 ≤"
                      title="Filter by Global_DRB1_Score ≤ value"
                      className="w-[88px] px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg text-xs font-mono text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                    />

                    <label className="inline-flex items-center gap-1.5 px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-800 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={zeroGlycoOnly}
                        onChange={(e) => setZeroGlycoOnly(e.target.checked)}
                        className="rounded border-slate-300 text-blue-600"
                      />
                      Glyco = 0
                    </label>

                    {availableStage3Pdbs.length > 0 && (
                      <label className="inline-flex items-center gap-1.5 px-2 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-emerald-800 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={stage3PdbOnly}
                          onChange={(e) => setStage3PdbOnly(e.target.checked)}
                          className="rounded border-slate-300 text-emerald-600"
                        />
                        3D PDB Only
                      </label>
                    )}

                    <button
                      type="button"
                      onClick={applyWetLabPreset}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-emerald-900 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 rounded-lg cursor-pointer"
                      title="Apply recommended Wet-Lab Synthesis screening thresholds"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" />
                      Wet-Lab Preset
                    </button>

                    <InfoTooltip
                      title="多维度候选阈值过滤器与 Wet-Lab Preset"
                      meaning="各筛选项含义：All K（按回复突变点数 K 过滤）、AF3 RMSD ≤ Å（全原子 CDR 偏差上限）、DockQ/pLDDT ≥（界面或局部置信度下限）、Germ ≥ %（人源种系同源率下限）、ADA ≤ %（预测抗药抗体率上限）、DRB1 ≤（HLA-DRB1 免疫表位分上限）、Glyco = 0（零 N-糖基化风险）、3D PDB Only（仅看拥有独立 AF3 PDB 坐标的分子）。"
                      method="启用筛选后，上方图表栏会自动出现「Chart Scope Sync」，可一键将全部 7 张图表同步聚焦至当前筛选子集。0001 与 0002 基线始终置顶保留。"
                      recommended="点击 Wet-Lab Preset 一键套用湿实验合成推荐门槛（VHVL: AF3 RMSD ≤ 0.85 Å, DockQ ≥ 0.90, Glyco=0；VHH: AF3 RMSD ≤ 1.10 Å, pLDDT ≥ 90, Glyco=0）。"
                    />

                    {hasActiveFilters && (
                      <button
                        type="button"
                        onClick={clearAllFilters}
                        className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                        Clear
                      </button>
                    )}

                    <div className="ml-auto flex items-center gap-2 font-mono text-slate-600 tabular-nums">
                      <span>
                        <strong>{pinnedBaselines.length}</strong> pinned +{' '}
                        <strong>{filteredSortedVariants.length}</strong> variants
                      </span>
                      <select
                        value={pageSize}
                        onChange={(e) => setPageSize(Number(e.target.value))}
                        className="px-2 py-1 bg-white border border-slate-300 rounded-md text-xs text-slate-800"
                        title="Variants per page (0001 & 0002 always stay pinned at top)"
                      >
                        <option value={25}>25 / page</option>
                        <option value={50}>50 / page</option>
                        <option value={100}>100 / page</option>
                        <option value={0}>Show All</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* High-Density Sortable & Curatable Table with Frozen Header + Frozen 0001/0002 Baselines */}
                <div className="overflow-auto max-h-[620px]">
                  {(() => {
                    const renderCandidateRow = (
                      row: CandidateRow,
                      isFrozenBaseline: boolean,
                      isLastFrozenBaseline: boolean
                    ) => {
                      const key = rowKey(row);
                      const excluded = !row.isBaseline && excludedKeys.has(key);
                      const isSelected = selectedRow && rowKey(selectedRow) === key;
                      const isExactS3 = hasExactStage3Pdb(row);
                      const inRadar = effectiveRadarKeys.includes(key);

                      // Use opaque solid backgrounds on frozen baseline rows so scrolled variants never bleed through
                      const rowBgClass = excluded
                        ? 'bg-slate-50 opacity-45 line-through'
                        : isSelected
                          ? 'bg-[#EFF6FF]'
                          : row.baselineType === 'Parental_Murine'
                            ? 'bg-[#FFF1F2] hover:bg-[#FFE4E6]'
                            : row.baselineType === 'Humanized_Original'
                              ? 'bg-[#FFFBEB] hover:bg-[#FEF3C7]'
                              : 'bg-white hover:bg-blue-50/40';

                      const cellBorderClass = isLastFrozenBaseline
                        ? 'border-b-2 border-slate-300'
                        : isFrozenBaseline
                          ? 'border-b border-rose-200'
                          : 'border-b border-slate-100';

                      return (
                        <tr
                          key={key}
                          onClick={() => setSelectedRow(row)}
                          className={`group transition-colors cursor-pointer font-mono tabular-nums font-normal ${rowBgClass}`}
                        >
                          {isDreamteamActive && (
                            <td
                              className={`px-3 py-2 text-center bg-inherit ${cellBorderClass}`}
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="checkbox"
                                checked={row.isBaseline || !excluded}
                                disabled={row.isBaseline}
                                onChange={() => toggleRowKeep(row)}
                                title={
                                  row.isBaseline
                                    ? 'Locked pinned baseline (0001/0002) required for report comparison'
                                    : 'Include in curated finalist export & Word report'
                                }
                                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500 disabled:opacity-70 cursor-pointer"
                              />
                            </td>
                          )}

                          {isDreamteamActive && (
                            <td
                              className={`px-2 py-2 text-center whitespace-nowrap bg-inherit ${cellBorderClass}`}
                              onClick={(e) => e.stopPropagation()}
                            >
                              {row.isBaseline ? (
                                <span
                                  className="inline-flex items-center gap-0.5 text-[10px] font-bold text-slate-600"
                                  title="Frozen reference baseline row"
                                >
                                  <Pin className="w-2.5 h-2.5 text-blue-600" />
                                  {row.baselineType === 'Parental_Murine' ? '#1' : '#2'}
                                </span>
                              ) : (
                                <div className="inline-flex items-center gap-0.5">
                                  <button
                                    type="button"
                                    onClick={() => moveDreamteamRow(row, -1)}
                                    className="p-1 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                                    title="Move up in Word report order"
                                  >
                                    <ArrowUp className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => moveDreamteamRow(row, 1)}
                                    className="p-1 text-slate-500 hover:text-blue-700 hover:bg-blue-50 rounded cursor-pointer"
                                    title="Move down in Word report order"
                                  >
                                    <ArrowDown className="w-3 h-3" />
                                  </button>
                                </div>
                              )}
                            </td>
                          )}

                          {visibleColumns.map((col) => (
                            <td
                              key={col.id}
                              className={`px-3 py-2 whitespace-nowrap text-slate-800 bg-inherit ${cellBorderClass} ${
                                col.align === 'right'
                                  ? 'text-right'
                                  : col.align === 'center'
                                    ? 'text-center'
                                    : 'text-left'
                              }`}
                            >
                              {col.render ? col.render(row) : (col.getValue(row) ?? '—')}
                            </td>
                          ))}

                          <td
                            className={`px-3 py-2 text-right whitespace-nowrap bg-inherit ${cellBorderClass}`}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => openIn3D(row)}
                                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-sans font-semibold rounded-md border cursor-pointer ${
                                  isExactS3
                                    ? 'text-emerald-800 bg-emerald-50 border-emerald-300 hover:bg-emerald-100'
                                    : 'text-blue-700 bg-blue-50 border-blue-200 hover:bg-blue-100'
                                }`}
                                title={
                                  isExactS3
                                    ? 'Exact AF3 PDB available — Inspect 3D Superposition vs 0001 Parental'
                                    : 'Inspect 3D Superposition vs 0001 Parental'
                                }
                              >
                                <Box className="w-3 h-3" />
                                3D
                              </button>
                              <button
                                type="button"
                                onClick={() => toggleRowInRadar(row)}
                                className={`inline-flex items-center gap-0.5 px-2 py-1 text-[11px] font-sans font-semibold rounded-md border cursor-pointer ${
                                  inRadar
                                    ? 'bg-cyan-600 border-cyan-600 text-white'
                                    : 'bg-white border-slate-300 text-slate-700 hover:border-cyan-400 hover:text-cyan-800'
                                }`}
                                title="Toggle this variant in the 6-Axis Radar Chart (max 5)"
                              >
                                <Activity className="w-3 h-3" />
                                {inRadar ? 'Radar' : '+Radar'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setSelectedRow(row)}
                                className="px-2 py-1 text-[11px] font-sans font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                              >
                                Seq
                              </button>
                              {isDreamteamActive && !row.isBaseline && (
                                <button
                                  type="button"
                                  onClick={() => toggleRowKeep(row)}
                                  className={`inline-flex items-center justify-center p-1 rounded-md border cursor-pointer ${
                                    excluded
                                      ? 'text-emerald-700 bg-emerald-50 border-emerald-200 hover:bg-emerald-100'
                                      : 'text-slate-500 bg-white border-slate-200 hover:text-rose-700 hover:border-rose-300 hover:bg-rose-50'
                                  }`}
                                  title={excluded ? 'Restore variant' : 'Exclude variant from curated export'}
                                >
                                  {excluded ? <Undo2 className="w-3 h-3" /> : <Trash2 className="w-3 h-3" />}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    };

                    return (
                      <table className="w-full border-separate border-spacing-0 text-xs">
                        <thead className="sticky top-0 z-20 bg-slate-100 shadow-[0_3px_10px_-4px_rgba(15,23,42,0.16)]">
                          <tr className="bg-slate-100">
                            {isDreamteamActive && (
                              <th className="px-3 py-2.5 text-center font-semibold text-slate-700 whitespace-nowrap bg-slate-100 border-b border-slate-300">
                                Keep
                              </th>
                            )}
                            {isDreamteamActive && (
                              <th className="px-2 py-2.5 text-center font-semibold text-slate-700 whitespace-nowrap bg-slate-100 border-b border-slate-300">
                                Order
                              </th>
                            )}
                            {visibleColumns.map((col) => {
                              const isSorted = sortColId === col.id;
                              const displayHeader = isVhh && col.vhhLabel ? col.vhhLabel : col.label;
                              return (
                                <th
                                  key={col.id}
                                  className={`px-3 py-2.5 font-sans text-[11px] font-bold text-slate-800 whitespace-nowrap select-none cursor-pointer hover:text-blue-700 bg-slate-100 border-b border-slate-300 ${
                                    col.align === 'right'
                                      ? 'text-right'
                                      : col.align === 'center'
                                        ? 'text-center'
                                        : 'text-left'
                                  }`}
                                  onClick={() => toggleSort(col.id)}
                                >
                                  <span className="inline-flex items-center gap-1">
                                    <span>{displayHeader}</span>
                                    <span onClick={(e) => e.stopPropagation()}>
                                      <InfoTooltip title={displayHeader} meaning={col.zhHint} />
                                    </span>
                                    <ArrowUpDown
                                      className={`w-3 h-3 shrink-0 ${
                                        isSorted ? 'text-blue-600' : 'text-slate-400'
                                      }`}
                                    />
                                  </span>
                                </th>
                              );
                            })}
                            <th className="px-3 py-2.5 text-right font-semibold text-slate-700 whitespace-nowrap bg-slate-100 border-b border-slate-300">
                              Actions
                            </th>
                          </tr>

                          {/* Frozen 0001 Parental & 0002 Humanized Baseline Rows */}
                          {pinnedBaselines.map((row, idx) =>
                            renderCandidateRow(row, true, idx === pinnedBaselines.length - 1)
                          )}
                        </thead>

                        <tbody className="font-mono tabular-nums">
                          {pagedVariants.map((row) => renderCandidateRow(row, false, false))}
                        </tbody>
                      </table>
                    );
                  })()}
                </div>

                {/* Pagination Footer */}
                {pageSize > 0 && totalPages > 1 && (
                  <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-slate-600">
                    <span>
                      Page <strong>{Math.min(currentPage, totalPages)}</strong> / {totalPages} · Showing variants{' '}
                      {(Math.min(currentPage, totalPages) - 1) * pageSize + 1}–
                      {Math.min(Math.min(currentPage, totalPages) * pageSize, filteredSortedVariants.length)} of{' '}
                      {filteredSortedVariants.length} (0001 &amp; 0002 pinned)
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={currentPage <= 1}
                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-300 rounded-md text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        Prev
                      </button>
                      <button
                        type="button"
                        disabled={currentPage >= totalPages}
                        onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-white border border-slate-300 rounded-md text-slate-700 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                      >
                        Next
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ==================== TAB 2: 3D STRUCTURAL SUPERPOSITION ==================== */}
          {studioTab === 'structure3d' && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
              {/* Left Candidate Selector Rail */}
              <div className="xl:col-span-3 tech-card rounded-2xl p-4 space-y-3 max-h-[760px] flex flex-col">
                <div className="space-y-2 pb-2 border-b border-slate-200">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono font-bold uppercase tracking-wider text-slate-700">
                      Select Variant ({rail3dRows.length})
                    </span>
                    {availableStage3Pdbs.length > 0 && (
                      <label className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-800 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={rail3dStage3Only}
                          onChange={(e) => setRail3dStage3Only(e.target.checked)}
                          className="rounded border-slate-300 text-emerald-600"
                        />
                        AF3 PDB ({availableStage3Pdbs.length})
                      </label>
                    )}
                  </div>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={rail3dSearch}
                      onChange={(e) => setRail3dSearch(e.target.value)}
                      placeholder="Filter ID or mutation..."
                      className="w-full pl-8 pr-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono text-slate-900 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div className="space-y-1.5 overflow-y-auto flex-1 pr-0.5">
                  {rail3dRows.slice(0, 120).map((row) => {
                    const rk = rowKey(row);
                    const isActive =
                      active3dCandidate && rowKey(active3dCandidate) === rk;
                    const isOverlay = overlayStructures.some((o) => o.id === `cand:${rk}`);
                    const canOverlay = row.baselineType !== 'Parental_Murine' && !isActive;
                    const muts = extractBackMutations(row, humanizedBaseline);
                    const exactS3 = hasExactStage3Pdb(row);
                    return (
                      <div
                        key={rk}
                        onClick={() => setActive3dCandidate(row)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setActive3dCandidate(row);
                          }
                        }}
                        className={`w-full text-left p-3 rounded-xl border transition-all cursor-pointer ${
                          isActive
                            ? 'bg-blue-50/90 border-blue-400 shadow-2xs'
                            : isOverlay
                              ? 'bg-emerald-50/50 border-emerald-300 hover:bg-emerald-50'
                              : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-bold text-slate-950 flex items-center gap-1.5">
                            {row.baselineType === 'Parental_Murine'
                              ? '0001 Parental'
                              : row.baselineType === 'Humanized_Original'
                                ? '0002 Humanized'
                                : `#${formatShortNo(row)} · K=${row.Mut_Count}`}
                            {exactS3 && (
                              <span className="px-1 py-0.2 rounded bg-emerald-100 text-emerald-800 text-[9px] font-bold">
                                AF3
                              </span>
                            )}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {canOverlay && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleOverlayCandidate(row);
                                }}
                                className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md border text-[10px] font-mono font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                                  isOverlay
                                    ? 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700'
                                    : 'bg-white border-slate-300 text-slate-600 hover:border-blue-400 hover:text-blue-700'
                                }`}
                                title={
                                  isOverlay
                                    ? 'Remove from 3D multi-structure superposition'
                                    : 'Add to 3D multi-structure superposition'
                                }
                              >
                                {isOverlay ? (
                                  <>
                                    <Layers className="w-2.5 h-2.5" />
                                    Overlay
                                  </>
                                ) : (
                                  <>
                                    <Plus className="w-2.5 h-2.5" />
                                    Overlay
                                  </>
                                )}
                              </button>
                            )}
                            <span className="font-mono text-[11px] font-semibold text-blue-700 tabular-nums">
                              {row.AF3_total_CDR_RMSD !== null
                                ? `${row.AF3_total_CDR_RMSD.toFixed(2)} Å`
                                : '—'}
                            </span>
                          </div>
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[11px] font-mono text-slate-500 tabular-nums">
                          {isVhh ? (
                            <span>pTM {fmtNum(row.AF3_pTM, 3)}</span>
                          ) : (
                            <span>DockQ {fmtNum(row.AF3_DockQ, 3)}</span>
                          )}
                          <span>Germ {row.Germline_Content?.toFixed(1) ?? '—'}%</span>
                        </div>
                        {muts.length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1">
                            {muts.slice(0, 6).map((m) => (
                              <span
                                key={m.fullLabel}
                                className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-[10px] font-mono font-semibold text-emerald-800"
                              >
                                {isVhh ? m.fullLabel.replace(/^VH:/, 'VHH:') : m.fullLabel}
                              </span>
                            ))}
                            {muts.length > 6 && (
                              <span className="text-[10px] font-mono text-slate-500">
                                +{muts.length - 6}
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Right 3D Superposition Stage */}
              <div className="xl:col-span-9">
                <PdbSuperpositionViewer
                  candidate={active3dCandidate}
                  parentalPdb={pdbPayload?.parentalPdb || null}
                  candidatePdb={pdbPayload?.candidatePdb || null}
                  parentalFile={pdbPayload?.parentalFile}
                  candidateFile={pdbPayload?.candidateFile}
                  sourceStage={pdbPayload?.sourceStage}
                  isApproximateDemo={pdbPayload?.isApproximateDemo}
                  demoNote={pdbPayload?.demoNote}
                  isVhh={isVhh}
                  loading={pdbLoading}
                  error={pdbError}
                  cdrs={reportCdrs}
                  mutations={active3dMutations}
                  parentalDiffSites={parentalDiffSites}
                  allCandidates={rail3dRows}
                  overlayStructures={overlayStructures}
                  onToggleOverlayCandidate={toggleOverlayCandidate}
                  onRemoveOverlay={handleRemoveOverlay}
                  onClearOverlays={handleClearOverlays}
                  onUploadLocalOverlayPdb={handleUploadLocalOverlayPdb}
                />
              </div>
            </div>
          )}

          {/* ==================== TAB 3: WORD REPORT (.DOCX) ONLINE PREVIEW ==================== */}
          {studioTab === 'word' && (
            <WordReportViewer
              doc={wordDoc}
              loading={wordLoading}
              error={wordError}
              onRefresh={fetchWordPreview}
              onDownloadDocx={hasWordReport ? () => triggerDownload('docx') : undefined}
              onUploadLocalDocx={handleUploadLocalDocx}
              isDemoMode={isDemoMode}
              hasUnsavedCuration={hasUnsavedCuration}
            />
          )}
        </>
      )}

      {/* ==================== SLIDE-OVER CANDIDATE DETAIL & UNIFIED 3-TRACK ALIGNMENT DRAWER ==================== */}
      {selectedRow && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/35 backdrop-blur-xs flex justify-end"
          onClick={() => setSelectedRow(null)}
        >
          <div
            className="w-full max-w-3xl bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Drawer Header */}
            <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 bg-slate-50/80">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold text-blue-700">
                    #{selectedRow.CleanNo} · {selectedRow.Bucket || `K=${selectedRow.Mut_Count}`}
                  </span>
                  {selectedRow.Selection_Channel && (
                    <span className="font-mono text-[11px] text-slate-500">
                      · {selectedRow.Selection_Channel}
                    </span>
                  )}
                </div>
                <h2 className="text-base font-extrabold text-slate-950 font-mono break-all mt-0.5">
                  {selectedRow.Name}
                </h2>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => openIn3D(selectedRow)}
                  className="tech-glow-btn inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white rounded-lg cursor-pointer"
                >
                  <Box className="w-3.5 h-3.5" />
                  3D Structure
                </button>
                <button
                  type="button"
                  onClick={() => copyCandidateFasta(selectedRow)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  Copy FASTA
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedRow(null)}
                  className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/70 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              {/* Wet-Lab Readiness & Baseline Delta Decision Card */}
              {(() => {
                const rmsdDelta0002 =
                  selectedRow.AF3_total_CDR_RMSD !== null &&
                  humanizedBaseline?.AF3_total_CDR_RMSD !== null &&
                  humanizedBaseline?.AF3_total_CDR_RMSD !== undefined
                    ? selectedRow.AF3_total_CDR_RMSD - humanizedBaseline.AF3_total_CDR_RMSD
                    : null;
                const germDelta0001 =
                  selectedRow.Germline_Content !== null &&
                  parentalBaseline?.Germline_Content !== null &&
                  parentalBaseline?.Germline_Content !== undefined
                    ? selectedRow.Germline_Content - parentalBaseline.Germline_Content
                    : null;
                const totalGlyco =
                  (selectedRow.VH_Glyco_Count ?? 0) + (isVhh ? 0 : (selectedRow.VL_Glyco_Count ?? 0));
                const rmsdThreshold = isVhh ? 1.1 : 0.85;
                const rmsdPass =
                  selectedRow.AF3_total_CDR_RMSD !== null &&
                  selectedRow.AF3_total_CDR_RMSD <= rmsdThreshold;
                const glycoPass = totalGlyco === 0;
                const instabPass =
                  (selectedRow.VH_Instability === null || selectedRow.VH_Instability < 40) &&
                  (isVhh || selectedRow.VL_Instability === null || selectedRow.VL_Instability < 40);
                const adaPass =
                  selectedRow.Predicted_ADA_Rate === null || selectedRow.Predicted_ADA_Rate <= 12;
                const drawerMuts = extractBackMutations(selectedRow, humanizedBaseline);
                const isExcludedNow =
                  isDreamteamActive && !selectedRow.isBaseline && excludedKeys.has(rowKey(selectedRow));

                return (
                  <div className="rounded-xl border border-slate-200 bg-gradient-to-br from-slate-50/90 to-blue-50/40 p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-emerald-700" />
                        <span className="text-xs font-bold text-slate-900">
                          Wet-Lab Synthesis Readiness &amp; Baseline Delta
                        </span>
                        <InfoTooltip
                          title="湿实验合成就绪度与基线增益摘要"
                          meaning="将当前候选直接与 0002（原始人源化）和 0001（鼠源母本）对比，快速核查 CDR 构象保真度、零 N-糖基化风险、蛋白不稳定性指数 (<40) 与低 ADA 风险四项湿实验准入指标。"
                        />
                      </div>
                      {isDreamteamActive && !selectedRow.isBaseline && (
                        <button
                          type="button"
                          onClick={() => toggleRowKeep(selectedRow)}
                          className={`px-2.5 py-1 text-[11px] font-semibold rounded-lg border cursor-pointer ${
                            isExcludedNow
                              ? 'bg-emerald-600 border-emerald-600 text-white hover:bg-emerald-700'
                              : 'bg-white border-rose-300 text-rose-700 hover:bg-rose-50'
                          }`}
                        >
                          {isExcludedNow ? 'Restore to Shortlist' : 'Exclude from Shortlist'}
                        </button>
                      )}
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono">
                      <div
                        className={`px-2.5 py-1.5 rounded-lg border ${
                          rmsdPass
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                            : 'bg-amber-50 border-amber-200 text-amber-900'
                        }`}
                      >
                        <div className="text-[10px] font-sans opacity-75">CDR Fidelity</div>
                        <div className="font-bold">
                          {rmsdPass ? `PASS (≤${rmsdThreshold} Å)` : `CHECK (>${rmsdThreshold} Å)`}
                        </div>
                      </div>
                      <div
                        className={`px-2.5 py-1.5 rounded-lg border ${
                          glycoPass
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                            : 'bg-rose-50 border-rose-200 text-rose-900'
                        }`}
                      >
                        <div className="text-[10px] font-sans opacity-75">N-Glycosylation</div>
                        <div className="font-bold">{glycoPass ? 'PASS (0 sites)' : `RISK (${totalGlyco})`}</div>
                      </div>
                      <div
                        className={`px-2.5 py-1.5 rounded-lg border ${
                          instabPass
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                            : 'bg-amber-50 border-amber-200 text-amber-900'
                        }`}
                      >
                        <div className="text-[10px] font-sans opacity-75">Stability (II &lt; 40)</div>
                        <div className="font-bold">{instabPass ? 'STABLE' : 'BORDERLINE'}</div>
                      </div>
                      <div
                        className={`px-2.5 py-1.5 rounded-lg border ${
                          adaPass
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                            : 'bg-amber-50 border-amber-200 text-amber-900'
                        }`}
                      >
                        <div className="text-[10px] font-sans opacity-75">Clinical ADA</div>
                        <div className="font-bold">
                          {selectedRow.Predicted_ADA_Rate === null
                            ? 'N/A'
                            : adaPass
                              ? `LOW (${selectedRow.Predicted_ADA_Rate.toFixed(1)}%)`
                              : `ELEVATED (${selectedRow.Predicted_ADA_Rate.toFixed(1)}%)`}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] font-mono text-slate-700 pt-1 border-t border-slate-200/70">
                      {rmsdDelta0002 !== null && !selectedRow.isBaseline && (
                        <span>
                          vs 0002 RMSD:{' '}
                          <strong className={rmsdDelta0002 <= 0 ? 'text-emerald-700' : 'text-rose-700'}>
                            {fmtSignedDelta(rmsdDelta0002, 3, ' Å')}
                          </strong>
                        </span>
                      )}
                      {germDelta0001 !== null && !selectedRow.isBaseline && (
                        <span>
                          vs 0001 Germline:{' '}
                          <strong className={germDelta0001 >= 0 ? 'text-blue-700' : 'text-rose-700'}>
                            {fmtSignedDelta(germDelta0001, 1, '%')}
                          </strong>
                        </span>
                      )}
                      {drawerMuts.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="text-slate-500">Back-Muts ({drawerMuts.length}):</span>
                          {drawerMuts.map((m) => (
                            <span
                              key={m.fullLabel}
                              className="px-1.5 py-0.5 rounded bg-emerald-100/80 border border-emerald-300 text-emerald-900 text-[10px] font-semibold"
                            >
                              {isVhh ? m.fullLabel.replace(/^VH:/, 'VHH:') : m.fullLabel}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* Key Metrics Grid (VHH / VHVL Adaptive with InfoTooltips) */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono tabular-nums">
                {[
                  {
                    k: 'AF3 Total CDR RMSD',
                    v: `${fmtNum(selectedRow.AF3_total_CDR_RMSD, 3)} Å`,
                    tip: 'AlphaFold3 最终精修结构的全原子 CDR 总 RMSD（相对 0001 鼠源母本，越低说明抗原结合环构象越保真）。',
                  },
                  isVhh
                    ? {
                        k: 'AF3 Fold pTM',
                        v: fmtNum(selectedRow.AF3_pTM, 3),
                        tip: 'AlphaFold3 单域纳米抗体整体折叠质量评分（0–1，越接近 1 折叠越稳健）。',
                      }
                    : {
                        k: 'AF3 Interface DockQ',
                        v: fmtNum(selectedRow.AF3_DockQ, 3),
                        tip: 'AlphaFold3 VH/VL 重轻链二聚界面配对质量得分（0–1，≥0.90 为高度保真）。',
                      },
                  {
                    k: 'AF3 pLDDT',
                    v: fmtNum(selectedRow.AF3_pLDDT, 2),
                    tip: 'AlphaFold3 逐残基局部结构置信度均值（0–100，≥90 为极高置信度）。',
                  },
                  isVhh
                    ? {
                        k: 'Back-Mut Count',
                        v: `K = ${selectedRow.Mut_Count}`,
                        tip: '相对 0002 初始人源化序列引入的骨架回复突变点数量 K（越少则越接近人类种系）。',
                      }
                    : {
                        k: 'pTM / ipTM',
                        v: `${fmtNum(selectedRow.AF3_pTM, 2)} / ${fmtNum(selectedRow.AF3_ipTM, 2)}`,
                        tip: 'pTM 为整体折叠质量，ipTM 为 VH/VL 链间相互作用界面置信度（均为 0–1，越高越好）。',
                      },
                  {
                    k: isVhh ? 'VHH Germline' : 'Germline (H/L)',
                    v: isVhh
                      ? `${fmtNum(selectedRow.Germline_Content, 1)}%`
                      : `${fmtNum(selectedRow.Germline_Content, 1)}% (${fmtNum(selectedRow.Heavy_Germline_Content, 0)}/${fmtNum(selectedRow.Light_Germline_Content, 0)})`,
                    tip: '与人类 IMGT 种系基因的序列同源性百分比（Total 及 VH/VL 分链，越高越接近人源）。',
                  },
                  {
                    k: 'Predicted ADA Rate',
                    v: selectedRow.Predicted_ADA_Rate !== null ? `${selectedRow.Predicted_ADA_Rate.toFixed(2)}%` : '—',
                    tip: '基于 NetMHCIIpan DRB1 表位负荷拟合的临床抗药抗体 (ADA) 预测发生率（越低越安全）。',
                  },
                  {
                    k: 'Global HLA-DRB1',
                    v: fmtNum(selectedRow.Global_DRB1_Score, 1),
                    tip: '全长序列在人类高频 HLA-DRB1 等位基因上的 MHC-II T 细胞表位综合负荷得分（越低越不易引发免疫反应）。',
                  },
                  {
                    k: 'ProGen2 Perplexity',
                    v: fmtNum(selectedRow.ProGen2_Perplexity, 3),
                    tip: 'ProGen2 蛋白质语言模型困惑度（越低表示突变组合越符合天然高表达抗体进化分布）。',
                  },
                ].map((m) => (
                  <div key={m.k} className="bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] font-sans font-semibold uppercase text-slate-500 truncate">
                        {m.k}
                      </span>
                      <InfoTooltip title={m.k} meaning={m.tip} />
                    </div>
                    <div className="text-sm font-bold text-slate-950 mt-0.5">{m.v}</div>
                  </div>
                ))}
              </div>

              {/* VH / VL Physicochemical Comparison Table */}
              <div className="border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800">
                    {isVhh ? 'VHH Developability & Germline Profile' : 'VH & VL Developability & Germline Profile'}
                  </span>
                  <InfoTooltip
                    title="理化成药性与种系归属明细"
                    meaning="汇总分子量 (MW)、等电点 (pI)、疏水均值 (GRAVY，负值越亲水)、不稳定指数 (Instab. < 40 为稳定)、pH 7.4 净电荷、N-糖基化位点 (N-X-S/T) 及最近人类 V/J 种系基因。"
                  />
                </div>
                <table className="w-full text-xs font-mono tabular-nums">
                  <thead className="bg-slate-50/50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th className="px-3 py-1.5 text-left font-sans">Chain</th>
                      <th className="px-3 py-1.5 text-right">Len</th>
                      <th className="px-3 py-1.5 text-right">MW (Da)</th>
                      <th className="px-3 py-1.5 text-right">pI</th>
                      <th className="px-3 py-1.5 text-right">GRAVY</th>
                      <th className="px-3 py-1.5 text-right">Instab.</th>
                      <th className="px-3 py-1.5 text-right">Chg 7.4</th>
                      <th className="px-3 py-1.5 text-right">Glyco</th>
                      <th className="px-3 py-1.5 text-left">V / J Germline</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    <tr>
                      <td className="px-3 py-2 font-bold text-blue-700">{isVhh ? 'VHH' : 'VH'}</td>
                      <td className="px-3 py-2 text-right">{fmtNum(selectedRow.VH_Length, 0)}</td>
                      <td className="px-3 py-2 text-right">{fmtNum(selectedRow.VH_MW, 1)}</td>
                      <td className="px-3 py-2 text-right">{fmtNum(selectedRow.VH_pI, 2)}</td>
                      <td className="px-3 py-2 text-right">{fmtNum(selectedRow.VH_GRAVY, 3)}</td>
                      <td className="px-3 py-2 text-right">{fmtNum(selectedRow.VH_Instability, 2)}</td>
                      <td className="px-3 py-2 text-right">{fmtNum(selectedRow.VH_Charge_pH7_4, 2)}</td>
                      <td className="px-3 py-2 text-right">
                        {fmtNum(selectedRow.VH_Glyco_Count, 0)}
                        {selectedRow.VH_Glyco_Sites ? ` (${selectedRow.VH_Glyco_Sites})` : ''}
                      </td>
                      <td className="px-3 py-2 text-left text-[11px] text-slate-600">
                        {selectedRow.Heavy_V_Germline || '—'} / {selectedRow.Heavy_J_Germline || '—'}
                      </td>
                    </tr>
                    {!isVhh && selectedRow.VL && (
                      <tr>
                        <td className="px-3 py-2 font-bold text-cyan-700">VL</td>
                        <td className="px-3 py-2 text-right">{fmtNum(selectedRow.VL_Length, 0)}</td>
                        <td className="px-3 py-2 text-right">{fmtNum(selectedRow.VL_MW, 1)}</td>
                        <td className="px-3 py-2 text-right">{fmtNum(selectedRow.VL_pI, 2)}</td>
                        <td className="px-3 py-2 text-right">{fmtNum(selectedRow.VL_GRAVY, 3)}</td>
                        <td className="px-3 py-2 text-right">{fmtNum(selectedRow.VL_Instability, 2)}</td>
                        <td className="px-3 py-2 text-right">{fmtNum(selectedRow.VL_Charge_pH7_4, 2)}</td>
                        <td className="px-3 py-2 text-right">
                          {fmtNum(selectedRow.VL_Glyco_Count, 0)}
                          {selectedRow.VL_Glyco_Sites ? ` (${selectedRow.VL_Glyco_Sites})` : ''}
                        </td>
                        <td className="px-3 py-2 text-left text-[11px] text-slate-600">
                          {selectedRow.Light_V_Germline || '—'} / {selectedRow.Light_J_Germline || '—'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Unified Multi-Color 3-Track Sequence Alignments */}
              {renderThreeTrackSequence(
                'VH',
                selectedRow.VH,
                selectedRow.Heavy_V_Germline
              )}
              {!isVhh &&
                selectedRow.VL &&
                renderThreeTrackSequence(
                  'VL',
                  selectedRow.VL,
                  selectedRow.Light_V_Germline
                )}
            </div>
          </div>
        </div>
      )}

      {/* Stage 1 CDR Report Modal */}
      {showReportModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/40 backdrop-blur-xs flex items-center justify-center p-6"
          onClick={() => setShowReportModal(false)}
        >
          <div
            className="w-full max-w-4xl max-h-[82vh] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-950">
                CDR Boundary Analysis Report
              </h3>
              <button
                type="button"
                onClick={() => setShowReportModal(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <pre className="flex-1 overflow-auto p-5 text-xs font-mono leading-relaxed text-slate-800 whitespace-pre-wrap">
              {reportTxt}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
