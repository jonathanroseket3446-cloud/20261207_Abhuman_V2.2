import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  Box,
  CheckCircle2,
  Compass,
  Cpu,
  Dna,
  FileText,
  HelpCircle,
  History,
  Layers,
  Lock,
  Palette,
  Search,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Wrench,
} from 'lucide-react';
import { APP_BUILD_DATE, APP_NAME, APP_VERSION, CHANGELOG } from '../utils/version';
import { CDR_COLOR_MAP, FR_COLOR_MAP } from '../utils/cdrColors';

export type HelpSectionId =
  | 'quickstart'
  | 'settings'
  | 'cdr'
  | 'parameters'
  | 'analytics'
  | 'visualizers'
  | 'curation'
  | 'faq'
  | 'changelog';

interface HelpPageProps {
  initialSection?: HelpSectionId | null;
}

interface MetricDocItem {
  category:
    | 'Structure & CDR'
    | 'Humanization & Germline'
    | 'Immunogenicity & Naturalness'
    | 'Developability & CMC'
    | '3D, Sequence & Word'
    | 'UI Buttons & Filters';
  uiLabel: string;
  csvCol: string;
  direction: string;
  meaning: string;
  usage: string;
}

const METRICS_DICTIONARY: MetricDocItem[] = [
  // Structure & CDR
  {
    category: 'Structure & CDR',
    uiLabel: 'Composite Score / Rank Score',
    csvCol: 'Final_Score / Composite_Score / Pareto_Rank',
    direction: '越高越好 (↑)',
    meaning:
      'Stage 5 终选综合排序分，耦合结构保真度、人源化程度、免疫原性安全边际、理化成药性与高斯 K 惩罚项。',
    usage: '综合梯队排序主标尺；在表格与帕累托散点图中位于高人源化与低 RMSD 交界处的候选通常排名靠前。',
  },
  {
    category: 'Structure & CDR',
    uiLabel: 'AF3 Total CDR RMSD (Å)',
    csvCol: 'AF3_total_CDR_RMSD',
    direction: '越低越好 (↓)',
    meaning:
      '经 AlphaFold3 精修折叠后，将候选与 0001 母本按框架区 FR 刚体叠合后，量测到的全部 CDR 环（VHH: H1–H3；VHVL: H1–H3 + L1–L3）全原子均方根偏差。',
    usage: '亲和力保持的第一结构底线：通常 ≤ 0.60 Å 为极佳，≤ 1.00 Å 为可接受安全区，> 1.50 Å 需重点核查 H3/L3 局部偏移。',
  },
  {
    category: 'Structure & CDR',
    uiLabel: 'AF3 Confidence (pLDDT) & Fold pTM',
    csvCol: 'AF3_pLDDT / AF3_pTM',
    direction: '越高越好 (↑)',
    meaning:
      'AlphaFold3 残基局部折叠置信度（pLDDT 0–100）与全局折叠拓扑分（pTM 0–1）。VHH 体系在 Chart 01 中以 pLDDT 作为纵轴核验结构置信度。',
    usage: '建议 pLDDT ≥ 90、pTM ≥ 0.85；若某候选 RMSD 低但置信度骤降，需在 3D 面板切换 AF3 pLDDT 着色复核。',
  },
  {
    category: 'Structure & CDR',
    uiLabel: 'AF3 Interface DockQ & ipTM (仅 VHVL)',
    csvCol: 'AF3_DockQ / AF3_ipTM',
    direction: '越高越好 (↑)',
    meaning:
      '双链 Fab 抗体专属指标：衡量人源化后重链与轻链界面配对质量（DockQ 0–1）及双链界面置信度（ipTM 0–1）。VHH 单域抗体自动隐藏。',
    usage: '在 Chart 01 中作为 VHVL 纵轴，建议 DockQ ≥ 0.90、ipTM ≥ 0.85，防止因界面扭转导致抗原结合口袋错位。',
  },
  {
    category: 'Structure & CDR',
    uiLabel: 'Sub-CDR Loop RMSD (All-Atom & Cα)',
    csvCol: 'AF3_VH_CDR1..3_RMSD, AF3_VL_CDR1..3_RMSD (及 *_CA_RMSD)',
    direction: '越低越好 (↓)',
    meaning:
      '单个互补决定区环的局部全原子与 Cα 偏差。CDR-H3 处于抗原结合口袋核心，是决定亲和力的最敏感环路。',
    usage: '在 Chart 07（Sub-Loop Fidelity Heatmap）中支持 All-Atom / Cα 双模式逐行扫描，优先淘汰 H3 偏移过大的高风险分子。',
  },
  // Humanization & Germline
  {
    category: 'Humanization & Germline',
    uiLabel: 'Total / Heavy / Light Germline Identity (%)',
    csvCol: 'Germline Content / Heavy Germline Content / Light Germline Content',
    direction: '越高越好 (↑)',
    meaning:
      '基于 IMGT 人类种系基因库（IGHV/IGKV/IGLV）计算的框架区人源种系同源率百分比。',
    usage: '临床抗体人源化核心验收指标之一，一般期望框架区一致性 ≥ 85%（VHH 视骆驼科 Hallmark 位点要求可适当放宽至 78–84%）。',
  },
  {
    category: 'Humanization & Germline',
    uiLabel: 'BioPhi OASis Identity & Percentile',
    csvCol: 'OASis Identity / OASis Percentile',
    direction: '越高越好 (↑)',
    meaning:
      '基于 Observed Antibody Space 人类天然抗体 9-mer 肽段覆盖率计算的“人类自然度”得分及其在临床获批抗体库中的百分位排名。',
    usage: 'OASis Identity 越高表示非人源 9-mer 片段越少；与 Germline Content 互补，能捕捉跨框架-CDR 边界的潜在非人源表位。',
  },
  {
    category: 'Humanization & Germline',
    uiLabel: 'Back-Mutation Budget (K) / VH & VL Counts',
    csvCol: 'Total_Mutations / VH_Mutations / VL_Mutations',
    direction: '贴近 Sweet Spot K',
    meaning:
      '相对 0002 全人源化模板保留的母本回复突变位点总数（K）。K 越小人源化程度越高，K 越大越偏向保守维持母本结构。',
    usage: '在 Chart 05（Back-Mutation Budget K Trade-Off）中观察 0002 (K=0) → K=1..N 的拐点，定位性价比最高的 Sweet Spot K。',
  },
  // Immunogenicity & Naturalness
  {
    category: 'Immunogenicity & Naturalness',
    uiLabel: 'Predicted ADA Rate (%)',
    csvCol: 'Predicted_ADA_Rate(%)',
    direction: '越低越好 (↓)',
    meaning:
      '结合 NetMHCIIpan 4.x MHC-II HLA-DRB1 结合肽段密度拟合出的临床抗药抗体（Anti-Drug Antibody）风险预测百分比。',
    usage: '在 Chart 02（Humanness vs ADA）与 Chart 03（DRB1 vs ADA）中优先选择 ≤ 11% 的候选，并对比 0001 母本的下降幅度。',
  },
  {
    category: 'Immunogenicity & Naturalness',
    uiLabel: 'Global / VH / VL HLA-DRB1 Score',
    csvCol: 'Global_DRB1_Score / VH_DRB1_Score / VL_DRB1_Score',
    direction: '越低越好 (↓)',
    meaning:
      '覆盖高人群频率 HLA-DRB1 等位基因的强/中结合 T 细胞表位综合负荷分。',
    usage: '在 Chart 03（DRB1 vs ADA）与 Chart 04（DRB1 vs Germline Identity）中联合排雷，筛选低表位负荷且高人源化的候选。',
  },
  {
    category: 'Immunogenicity & Naturalness',
    uiLabel: 'ProGen2 Perplexity (Global / VH / VL)',
    csvCol: 'ProGen2_Perplexity / ProGen2_VH_PPL / ProGen2_VL_PPL',
    direction: '越低越好 (↓)',
    meaning:
      '大型蛋白质语言模型 ProGen2 评估的序列困惑度（Perplexity）。数值越低代表氨基酸局部组合越符合天然进化规律、表达与折叠稳定性越高。',
    usage: '自动归一化映射至 Chart 06（6-Axis Multi-Objective Radar）的 Naturalness 维度，并在主表中提供全量对比。',
  },
  // Developability & CMC
  {
    category: 'Developability & CMC',
    uiLabel: 'Isoelectric Point (pI) & GRAVY Hydropathy',
    csvCol: 'VH_pI / VL_pI / VH_GRAVY / VL_GRAVY',
    direction: 'pI 7.0–9.0 | GRAVY 偏负佳',
    meaning:
      '重链/轻链理论等电点（pI）与 Kyte-Doolittle 平均疏水指数（GRAVY）。GRAVY 越低表示整体亲水性越好、疏水聚集倾向越低。',
    usage: '在 Analytics 主表 CMC 列中核查，可配合 3D 视图中的 SES Hydrophobicity 表面定位暴露的局部疏水斑块。',
  },
  {
    category: 'Developability & CMC',
    uiLabel: 'Instability Index & Hydrophobic Patches',
    csvCol: 'VH_Instability / VL_Instability / VH_Hydro_Patches',
    direction: '越低越好 (↓)',
    meaning:
      '序列热力学不稳定指数（通常 < 40 判定为稳定）及连续疏水斑块数量，用于评估高浓度制剂下的物理稳定性与粘度风险。',
    usage: '用于同一梯队多候选之间的 CMC 决胜筛选，剔除引入额外疏水斑块的突变组合。',
  },
  {
    category: 'Developability & CMC',
    uiLabel: 'Glycosylation & Chemical PTM Liabilities',
    csvCol: 'VH_Glyco_Count / VH_Deamidation / VH_Isomerization / VH_Oxidation',
    direction: '越少越好 (↓)',
    meaning:
      '统计 CDR 及关键框架中的化学不稳定性基序：N-糖基化（N-X-S/T）、脱酰胺（NG/NS/NT）、异构化（DG/DS）及氧化（暴露 M/W）位点数。',
    usage: '在 Analytics 主表与单分子 Sequence 抽屉中复核，确保人源化回复突变未新引入 N-糖基化或高危脱酰胺位点。',
  },
  // 3D, Sequence & Word
  {
    category: '3D, Sequence & Word',
    uiLabel: 'Multi-Structure + Overlay & Set Ref',
    csvCol: '3D Workspace (3Dmol.js + Kabsch)',
    direction: '任意 2+ 结构动态叠合',
    meaning:
      '在 3D 视图左侧结构列表中点击 + Overlay 可同时叠加任意多个候选 PDB；点击某结构的 Set Ref 可即时切换刚体叠合参考基准，并实时重算其余结构的 FR Cα 与 CDR Cα RMSD。',
    usage: '不仅可对比“候选 vs 0001 母本”，还可直接将 Top #1 与 Top #2 或本地上传的晶体结构（.pdb）互相对照。',
  },
  {
    category: '3D, Sequence & Word',
    uiLabel: 'Independent Per-Structure Coloring, Solo & Styles',
    csvCol: 'Apply Scope · CDR / Chain / pLDDT · Ribbon / Tube / Line',
    direction: '单结构独立控制 · 互不干扰',
    meaning:
      '顶部着色栏可通过 Apply 作用域限定仅修改单个结构或全部结构；结构列表中每条记录均内置独立 CDR / Chain / pLDDT 开关、分链自定义调色、Ribbon / Tube / Line 样式切换、透明度滑块与 Solo (S) 独显按钮。',
    usage: '例如让候选体展示 AF3 pLDDT 或 CDR Colors，同时将 0001 母本保持为半透明橙色 Tube 骨架，快速对比局部构象偏移。',
  },
  {
    category: '3D, Sequence & Word',
    uiLabel: '3D Scene Presets, CDR Sticks Studio & Dim FR',
    csvCol: 'Standard / CDR-H3 Rotamers / AF3 QA / Hydrophobic',
    direction: '一键科研场景 + 逐环侧链精调',
    meaning:
      '内置 4 套一键科研场景预设；开启 CDR Sticks 后可按 By CDR Loop / By Structure / CPK / pLDDT / Custom（逐结构自定义颜色）着色，支持 CDR-H1–L3 逐环开关、Sidechain 纯侧链、N/O/S 杂原子色、粗细调节及 Dim FR 骨架虚化。',
    usage: '检查 CDR-H3 侧链旋转异构体时点击 CDR-H3 Rotamers 预设；即使关闭侧链棍棒，仍可通过 CDR Palette 自定义各环颜色并同步至飘带与下方 RMSD 卡片。',
  },
  {
    category: '3D, Sequence & Word',
    uiLabel: 'Molecular Surface (SES), Measure Å & Click-to-Pin',
    csvCol: 'Kyte-Doolittle Surface · 3D Å Ruler · Pinned Labels',
    direction: '60fps 实时调透明 · 跨结构精确测距',
    meaning:
      'Surface (SES) 支持 Paratope / Primary Full / All Visible 范围与疏水性（Kyte-Doolittle + Trp/Tyr 芳香斑块）、CDR、结构及 pLDDT 着色，拖动透明度无需重算网格；Measure Å 支持跨结构点选任意两原子绘制虚线与 Å 距离；常规模式下单击任意原子可固定/取消 3D 残基标签。',
    usage: '排查高浓度聚集风险时启用 Hydrophobic 预设；量测关键氢键/侧链位移时开启 Measure Å，点击顶部测量或标签芯片可一键平滑聚焦镜头，按 Esc 逐级退出。',
  },
  {
    category: '3D, Sequence & Word',
    uiLabel: 'Word Report 5-Level Outline & Adaptive Bastion Transport',
    csvCol: '*_Humanization_Report.docx',
    direction: '在线 5 级大纲 + 自适应双通道校验',
    meaning:
      '在线解析远程或本地上传的 .docx 报告，自动构建 5 级交互大纲、关键词高亮定位、高清配图与等宽三轨序列矩阵。远程传输先在独立会话自动探测并缓存 SFTP 能力，不可用时零延迟切换为 128/256 KB 分块纯 ASCII Base64 并执行 stat 字节与 ZIP EOCD 完整性校验。',
    usage: '彻底消除经由 JumpServer 堡垒机拉取大体积 Word 文件时的二进制截断、卡死或损坏风险。',
  },
  // UI Buttons & Filters
  {
    category: 'UI Buttons & Filters',
    uiLabel: 'Table Scope Sync (Table Top N / Full Dataset)',
    csvCol: 'Analytics Global Scope Switch',
    direction: '全 7 图联动过滤',
    meaning:
      '顶部作用域切换器可将全部 7 张分析图表与当前候选表的搜索、K 筛选及 Top N 视图实时同步，或切回完整数据集全景对比。',
    usage: '聚焦审查前 10 名候选时开启 Table Top N，图表会立刻剔除噪声点并放大高优梯队细节。',
  },
  {
    category: 'UI Buttons & Filters',
    uiLabel: 'Pinned Baselines (0001 & 0002)',
    csvCol: 'Frozen Row #1 & #2',
    direction: '强制置顶保护',
    meaning:
      '0001 Parental（亲本）与 0002 Humanized_Original（初始全人源化）在候选表与 Chart 7 热图中永久冻结于第 1–2 行，随滚动始终可见且禁止删除。',
    usage: '确保在任意排序或删减候选后，下游脚本 18 生成的三向对比表与热图基准绝不丢失。',
  },
  {
    category: 'UI Buttons & Filters',
    uiLabel: 'Sync CSV & Regenerate Word',
    csvCol: '18_generate_word_report.py',
    direction: '远程无损重绘交付物',
    meaning:
      '将您在线筛选精简后的 Dreamteam CSV 写回远程（首次写回前自动备份 .orig.csv），并立即远程触发脚本 18 重新生成对应的 Word 报告与基因合成 FASTA。',
    usage: '人工复核淘汰个别高风险分子后，1–2 分钟即可获得完全同步的最新交付报告，无需重跑 AF3。',
  },
];

const NAV_ITEMS: Array<{ id: HelpSectionId; num: string; label: string; sub: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'quickstart', num: '01', label: 'Quickstart & Map', sub: '快速上手与工作台全景', icon: Compass },
  { id: 'settings', num: '02', label: 'Settings & SSH', sub: '集群连接与堡垒机传输', icon: Server },
  { id: 'cdr', num: '03', label: 'CDR & Palette', sub: '序列解析与全局配色标准', icon: Palette },
  { id: 'parameters', num: '04', label: 'Stages & Monitor', sub: '五阶段参数与 Slurm 监控', icon: SlidersHorizontal },
  { id: 'analytics', num: '05', label: 'Charts & Glossary', sub: '7 大分析图表与指标词典', icon: BarChart3 },
  { id: 'visualizers', num: '06', label: '3D, Seq & Word', sub: '多结构叠合与报告查阅', icon: Box },
  { id: 'curation', num: '07', label: 'Curation & Export', sub: '候选精修与报告重绘', icon: ShieldCheck },
  { id: 'faq', num: '08', label: 'Troubleshooting', sub: '常见问题与排障指南', icon: Wrench },
  { id: 'changelog', num: '09', label: 'Release Notes', sub: `版本演进 (${APP_VERSION})`, icon: History },
];

export default function HelpPage({ initialSection }: HelpPageProps) {
  const [activeSection, setActiveSection] = useState<HelpSectionId>(initialSection || 'quickstart');
  const [glossarySearch, setGlossarySearch] = useState('');
  const [glossaryCat, setGlossaryCat] = useState<string>('ALL');

  const scrollTo = (id: HelpSectionId) => {
    setActiveSection(id);
    const el = document.getElementById(`help-${id}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  useEffect(() => {
    if (!initialSection) return;
    setActiveSection(initialSection);
    const timer = window.setTimeout(() => {
      const el = document.getElementById(`help-${initialSection}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [initialSection]);

  // Live Scroll-Spy via IntersectionObserver
  useEffect(() => {
    const sections = NAV_ITEMS.map((item) => document.getElementById(`help-${item.id}`)).filter(
      (el): el is HTMLElement => Boolean(el)
    );
    if (sections.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible.length > 0) {
          const matched = visible[0].target.id.replace(/^help-/, '') as HelpSectionId;
          setActiveSection(matched);
        }
      },
      { rootMargin: '-18% 0px -68% 0px', threshold: 0.01 }
    );

    sections.forEach((sec) => observer.observe(sec));
    return () => observer.disconnect();
  }, []);

  const glossaryCategories = useMemo(
    () => [
      'ALL',
      'Structure & CDR',
      'Humanization & Germline',
      'Immunogenicity & Naturalness',
      'Developability & CMC',
      '3D, Sequence & Word',
      'UI Buttons & Filters',
    ],
    []
  );

  const filteredGlossary = useMemo(() => {
    const q = glossarySearch.trim().toLowerCase();
    return METRICS_DICTIONARY.filter((item) => {
      if (glossaryCat !== 'ALL' && item.category !== glossaryCat) return false;
      if (!q) return true;
      return (
        item.uiLabel.toLowerCase().includes(q) ||
        item.csvCol.toLowerCase().includes(q) ||
        item.meaning.toLowerCase().includes(q) ||
        item.usage.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [glossarySearch, glossaryCat]);

  return (
    <div className="space-y-6 pb-12">
      {/* Unified Executive Reference Header */}
      <div className="tech-card tech-accent-bar rounded-2xl p-6 sm:p-7 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-3xl space-y-1.5">
            <p className="studio-kicker">
              {APP_NAME} · {APP_VERSION} · Build {APP_BUILD_DATE}
            </p>
            <h1 className="studio-page-title text-2xl sm:text-[28px] leading-tight">
              Scientific Reference Manual &amp; Operations Guide
            </h1>
            <p className="text-[13.5px] sm:text-sm text-slate-700 leading-relaxed">
              完整覆盖抗体人源化全链路操作说明——包含集群 SSH/堡垒机安全传输、5 行序列解析与统一配色规范、Stage 1–5 算力与 Slurm 监控、7 大交互分析图表与指标词典、多结构 3D 叠合与分链着色、5 级大纲 Word 在线审阅、候选精修重绘及常见排障。
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => scrollTo('analytics')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
              指标与界面词典
            </button>
            <button
              type="button"
              onClick={() => scrollTo('faq')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-[13px] font-semibold text-slate-800 bg-white border border-slate-300 hover:border-blue-400 hover:text-blue-700 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
            >
              <Wrench className="w-3.5 h-3.5 text-slate-500" />
              排障 FAQ
            </button>
          </div>
        </div>

        {/* 4-Tile Quick Capability Index */}
        <div className="grid grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200/90 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200/90 overflow-hidden">
          <div className="px-4 py-3">
            <p className="text-[11px] font-mono font-semibold text-slate-500">ANTIBODY FORMATS</p>
            <p className="text-[13.5px] font-bold text-slate-950 mt-0.5">VHH Nanobody &amp; VHVL Fab</p>
            <p className="text-xs text-slate-600 mt-0.5">自动识别单/双链结构与独立预设</p>
          </div>
          <div className="px-4 py-3">
            <p className="text-[11px] font-mono font-semibold text-slate-500">HPC TRANSPORT</p>
            <p className="text-[13.5px] font-bold text-slate-950 mt-0.5">Auto SFTP Probe / Base64</p>
            <p className="text-xs text-slate-600 mt-0.5">独立探测缓存 · 堡垒机防截断零等待</p>
          </div>
          <div className="px-4 py-3">
            <p className="text-[11px] font-mono font-semibold text-slate-500">ANALYTICS &amp; 3D</p>
            <p className="text-[13.5px] font-bold text-slate-950 mt-0.5">7 Charts · 4-Tier 3D Studio</p>
            <p className="text-xs text-slate-600 mt-0.5">Presets · CDR Sticks · SES Surface · Measure Å</p>
          </div>
          <div className="px-4 py-3">
            <p className="text-[11px] font-mono font-semibold text-slate-500">DELIVERABLES</p>
            <p className="text-[13.5px] font-bold text-slate-950 mt-0.5">5-Level Word · CSV · FASTA</p>
            <p className="text-xs text-slate-600 mt-0.5">在线精简候选 · 一键触发脚本 18 重绘</p>
          </div>
        </div>
      </div>

      {/* Main Two-Column Documentation Architecture */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Sticky Left Table of Contents with Live Scroll-Spy */}
        <aside className="lg:col-span-3 lg:sticky lg:top-20">
          <div className="tech-card rounded-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200/85 bg-gradient-to-r from-slate-50/90 via-white to-sky-50/40 flex items-center justify-between">
              <span className="text-xs font-mono font-bold text-slate-700 tracking-wider">CONTENTS</span>
              <span className="text-[11px] font-mono font-semibold text-blue-700">{APP_VERSION}</span>
            </div>
            <nav className="p-2 space-y-0.5">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => scrollTo(item.id)}
                    className={`w-full text-left px-3 py-2 rounded-xl transition-all flex items-start gap-2.5 cursor-pointer ${
                      active
                        ? 'bg-blue-50/90 text-blue-800 ring-1 ring-inset ring-blue-200/90'
                        : 'text-slate-700 hover:bg-slate-50 hover:text-slate-950'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        active ? 'text-blue-600' : 'text-slate-400'
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`text-[11px] font-mono tabular-nums ${
                            active ? 'text-blue-600 font-bold' : 'text-slate-400'
                          }`}
                        >
                          {item.num}
                        </span>
                        <span className="text-[13px] font-semibold truncate">{item.label}</span>
                      </div>
                      <p
                        className={`text-[11.5px] truncate mt-0.5 ${
                          active ? 'text-blue-700/85' : 'text-slate-500'
                        }`}
                      >
                        {item.sub}
                      </p>
                    </div>
                  </button>
                );
              })}
            </nav>
          </div>
        </aside>

        {/* Right Documentation Body */}
        <div className="lg:col-span-9 space-y-6 min-w-0">
          {/* ================================================================ */}
          {/* SECTION 01: QUICKSTART & WORKSPACE MAP */}
          {/* ================================================================ */}
          <section id="help-quickstart" className="scroll-mt-20 tech-card rounded-2xl p-6 sm:p-7 space-y-5">
            <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-slate-200/85">
              <div>
                <p className="text-[11px] font-mono font-bold text-blue-700 tracking-wider">SECTION 01</p>
                <h2 className="studio-section-title text-lg sm:text-[19px] mt-0.5">
                  Quickstart &amp; Five-Workspace Architecture（快速上手与工作台全景）
                </h2>
              </div>
              <Compass className="w-5 h-5 text-blue-600 shrink-0 mt-1" />
            </div>

            <p className="text-[13.5px] text-slate-700 leading-relaxed">
              {APP_NAME} 将高性能计算（HPC / Slurm）五阶段抗体人源化工程整合为一个统一的可视化工作台。无论您连接真实集群执行生产批次，还是零配置打开内置的真实 VHH / VHVL 演示数据集或离线本地文件，均可按照以下 5 步标准流程闭环完成：
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {[
                {
                  step: 'Step 1 · Settings（集群连接与工具链）',
                  desc: '填写 HPC 登录节点 SSH 信息（支持直连或 JumpServer 堡垒机），点击 Connect & Verify 自动校验远程 SCRIPT_DIR 与 squeue 可用性。SSH 密码仅驻留后端内存，绝不写入浏览器本地存储。',
                },
                {
                  step: 'Step 2 · Pipeline（靶点建队与强制位点锁定）',
                  desc: '拖入多个标准 5 行比对文件 (.txt)、*_mutation_sites.txt、文件夹或 .zip 压缩包。系统自动识别 VHH / VHVL 并按前缀配对突变文件；在全宽序列视图中点击高亮残基即可双向锁定强制回复突变，通过 6 项防坑体检后一键按优先级串行提交。',
                },
                {
                  step: 'Step 3 · Monitor（实时 Slurm 队列与断点续跑）',
                  desc: '每 15 秒自动同步每个靶点的 5 阶段检查点锚点（S1–S5）及 Slurm AF3MSA / AF3Fold 的运行中/排队中计数。支持查看实时日志、按任意阶段精准重跑（保护上游 AF3 缓存）及流式打包下载交付物。',
                },
                {
                  step: 'Step 4 · Analytics（7 大图表、多结构 3D 与 Word 交付）',
                  desc: '从 Monitor 一键跳转进入分析室，或直接切换内置 VHH / VHVL 真实演示数据集，或拖入本地 CSV / PDB / DOCX 离线审阅。在线筛选淘汰风险分子后，可一键同步远程 CSV 并调用脚本 18 重绘 Word 报告与基因合成 FASTA。',
                },
              ].map((card) => (
                <div
                  key={card.step}
                  className="p-4 rounded-xl bg-slate-50/75 border border-slate-200/85 space-y-1.5"
                >
                  <p className="text-[13.5px] font-bold text-slate-950">{card.step}</p>
                  <p className="text-[12.5px] text-slate-700 leading-relaxed">{card.desc}</p>
                </div>
              ))}
            </div>

            <div className="p-4 rounded-xl bg-blue-50/60 border border-blue-200/80 text-[13px] text-slate-800 space-y-1">
              <p className="font-bold text-blue-950">零 SSH 快速体验模式（Dual Real Demo &amp; Offline Inspector）</p>
              <p className="leading-relaxed">
                未连接集群时，直接进入顶部 <strong className="text-slate-950">Analytics</strong> 标签页即可自由切换两套真实完整案例（<strong className="font-mono">VHH Nanobody</strong> 单域纳米抗体与 <strong className="font-mono">VHVL Dual-Chain</strong> 双链单抗），体验全部 7 张图表、多结构 3D 叠合、三轨序列抽屉与 5 级大纲 Word 在线预览；也支持直接上传本地 CSV、PDB 与 .docx 文件进行离线审阅。
              </p>
            </div>
          </section>

          {/* ================================================================ */}
          {/* SECTION 02: CLUSTER SETTINGS, SSH & BASTION TRANSPORT */}
          {/* ================================================================ */}
          <section id="help-settings" className="scroll-mt-20 tech-card rounded-2xl p-6 sm:p-7 space-y-5">
            <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-slate-200/85">
              <div>
                <p className="text-[11px] font-mono font-bold text-blue-700 tracking-wider">SECTION 02</p>
                <h2 className="studio-section-title text-lg sm:text-[19px] mt-0.5">
                  Cluster Settings, SSH2 &amp; JumpServer Binary-Safe Transport（集群配置与安全传输）
                </h2>
              </div>
              <Server className="w-5 h-5 text-blue-600 shrink-0 mt-1" />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl bg-white border border-slate-200/90 space-y-2">
                <p className="text-[13.5px] font-bold text-slate-950">按需短连接架构（Zero Remote Daemon）</p>
                <ul className="text-[12.5px] text-slate-700 space-y-1.5 leading-relaxed list-disc pl-4">
                  <li>无需在远程 HPC 服务器部署任何常驻 Agent 或开放额外端口。</li>
                  <li>后端在执行探测、提交或拉取文件时即时建立 ssh2 短会话，任务完成后立即释放并启用 <code className="font-mono text-blue-800">keepaliveInterval</code> 保活。</li>
                  <li>原始 <code className="font-mono text-blue-800">01–18</code> 生信脚本在 <code className="font-mono text-blue-800">SCRIPT_DIR</code> 中保持只读零侵入，仅在每个靶点沙盒目录内自动生成独立的 <code className="font-mono text-blue-800">pipeline.env</code> 与串行调度器 <code className="font-mono text-blue-800">batch_run_all.sh</code>。</li>
                </ul>
              </div>

              <div className="p-4 rounded-xl bg-white border border-slate-200/90 space-y-2">
                <p className="text-[13.5px] font-bold text-slate-950">JumpServer 堡垒机自适应防截断引擎（v2.1+）</p>
                <ul className="text-[12.5px] text-slate-700 space-y-1.5 leading-relaxed list-disc pl-4">
                  <li>针对经过企业堡垒机（如 JumpServer）禁用 SFTP 或传输大体积 <code className="font-mono text-blue-800">.docx</code> 时传统原始二进制 <code className="font-mono">cat</code> 容易挂死、超时或混入控制符的问题，后端采用自适应能力探测与三层校验传输：</li>
                  <li>① 在独立连接会话中执行 SFTP 协议包探测（<code className="font-mono">realpath</code>）并按主机自动缓存结果；② SFTP 可用时优先走二进制安全 SFTP 通道（带空闲与总时长看门狗）；③ 若堡垒机禁用 SFTP，则直接零等待切换为 <strong>128/256 KB 分块纯 ASCII Base64</strong>，并逐块/整文件执行远端 <code className="font-mono">stat</code> 精确字节核验。</li>
                  <li>对所有 <code className="font-mono">.docx</code> 强制校验 ZIP 魔数头（<code className="font-mono">PK\x03\x04</code>）与中央目录结尾（EOCD）签名并写入精确 <code className="font-mono">Content-Length</code>，确保预览与下载 100% 完整。</li>
                </ul>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-700 font-bold">
                    <th className="py-2.5 px-3.5">配置项</th>
                    <th className="py-2.5 px-3.5">对应环境变量</th>
                    <th className="py-2.5 px-3.5">作用说明</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  <tr>
                    <td className="py-2.5 px-3.5 font-semibold text-slate-900">Remote Workspace Base</td>
                    <td className="py-2.5 px-3.5 font-mono text-blue-800">remoteBasePath</td>
                    <td className="py-2.5 px-3.5">HPC 共享存储根目录，批次隔离存放于 <code className="font-mono">&lt;base&gt;/jobs/&lt;BatchID&gt;/</code>。</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3.5 font-semibold text-slate-900">Pipeline Scripts Dir</td>
                    <td className="py-2.5 px-3.5 font-mono text-blue-800">SCRIPT_DIR</td>
                    <td className="py-2.5 px-3.5">远程预置的 <code className="font-mono">01–18</code> Python/Bash 流程脚本目录。</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3.5 font-semibold text-slate-900">4 Conda Environments</td>
                    <td className="py-2.5 px-3.5 font-mono text-blue-800">ENV_ANTIBODY / PROGEN / ADA / BIOPHI</td>
                    <td className="py-2.5 px-3.5">各阶段自动激活对应的主流程、ProGen2、NetMHCIIpan 与 BioPhi 独立环境。</td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3.5 font-semibold text-slate-900">Databases &amp; Partition</td>
                    <td className="py-2.5 px-3.5 font-mono text-blue-800">OASIS_DB / IMGT_DB_DIR / CPU_PARTITION</td>
                    <td className="py-2.5 px-3.5">OASis 9-mer 数据库、IMGT 人类种系库路径，以及 Stage 1 CPU MSA 分区与批间冷却秒数。</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>

          {/* ================================================================ */}
          {/* SECTION 03: SEQUENCE INTAKE, CDR PARSING & UNIFIED PALETTE */}
          {/* ================================================================ */}
          <section id="help-cdr" className="scroll-mt-20 tech-card rounded-2xl p-6 sm:p-7 space-y-5">
            <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-slate-200/85">
              <div>
                <p className="text-[11px] font-mono font-bold text-blue-700 tracking-wider">SECTION 03</p>
                <h2 className="studio-section-title text-lg sm:text-[19px] mt-0.5">
                  5-Line Alignment Syntax, CDR/Vernier Rules &amp; Unified Color Standard（序列解析与全局配色规范）
                </h2>
              </div>
              <Palette className="w-5 h-5 text-blue-600 shrink-0 mt-1" />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl bg-slate-50/80 border border-slate-200 space-y-2">
                <p className="text-[13px] font-bold text-slate-950">标准 5 行比对输入规范（与脚本 01 完全一致）</p>
                <pre className="p-3 rounded-lg bg-white border border-slate-200 text-[11.5px] font-mono text-slate-800 overflow-x-auto leading-relaxed">
{`TargetA VH                                   # Line 1: 链标题 (VH / VHH / VL)
QVQLQESGGGLVQAGGSLRLSCAASGRTFSSYAMGWFRQAPG...  # Line 2: 亲本模板序列 (Parental)
    .        +                                 # Line 3: 差异标记 (+强差异 / .保守差异)
QVQLVESGGGLVQPGGSLRLSCAASGRTFSSYAMGWFRQAPG...  # Line 4: 初始全人源化序列 (Humanized)
                         ^^^^^^^^^^  °         # Line 5: 特征符 (^ CDR区 / ° Vernier)`}
                </pre>
                <ul className="text-[12px] text-slate-700 space-y-1 leading-relaxed">
                  <li><code className="font-mono font-bold text-rose-700">^</code> 连续脱字符自动映射为 <strong>CDR1 / CDR2 / CDR3</strong> 坐标区间。</li>
                  <li><code className="font-mono font-bold text-amber-700">°</code> 度数符号标记对 CDR 构象至关重要的 <strong>Vernier 支撑位点</strong>。</li>
                  <li><code className="font-mono font-bold text-blue-700">+</code> / <code className="font-mono font-bold text-slate-700">.</code> 分别对应强化学差异与保守差异，由 <code className="font-mono">--mode</code> 控制候选突变池范围。</li>
                  <li>若输入包含 <code className="font-mono">VL</code> 轻链块则自动判定为 <strong>VHVL</strong>，仅含 <code className="font-mono">VH</code>/<code className="font-mono">VHH</code> 块则自动判定为 <strong>VHH</strong>；同前缀的 <code className="font-mono">*_mutation_sites.txt</code> 自动配对绑定。</li>
                </ul>
              </div>

              <div className="p-4 rounded-xl bg-white border border-slate-200 space-y-2.5">
                <p className="text-[13px] font-bold text-slate-950">交互式残基锁定 &amp; 单行全宽序列控制</p>
                <ul className="text-[12.5px] text-slate-700 space-y-1.5 leading-relaxed list-disc pl-4">
                  <li><strong>双向同步锁点</strong>：在序列视图中直接点击高亮的差异位点即可锁定/解锁强制回复突变（钴蓝角标），与下方文本框实时同步，提交时自动写入该靶点的强制突变文件。</li>
                  <li><strong>无缝单行/分行调节</strong>：拖动序列区顶部的每行残基宽度滑块，可从 30 aa 平滑拉至整条序列全长单行铺平展示，无需频繁换行即可纵览全链。</li>
                  <li><strong>区段聚光灯</strong>：点击顶部 Domain Topology Map 的任意 FR 或 CDR 色块可即时高亮聚焦该结构域。</li>
                </ul>
              </div>
            </div>

            {/* Global Unified 6-Region Scientific Color Standard */}
            <div className="space-y-2.5 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[13.5px] font-bold text-slate-950">
                  全局 6 区段统一科学色标（同步贯穿 Pipeline · 3D 叠合 · 三轨序列 · 热图 · Word 报告）
                </p>
                <span className="text-xs font-mono text-slate-500">src/utils/cdrColors.ts · Single Source of Truth</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
                {Object.values(CDR_COLOR_MAP).map((tok) => (
                  <div
                    key={tok.key}
                    className="p-2.5 rounded-xl border flex items-center gap-2.5 bg-white"
                    style={{ borderColor: tok.borderHex }}
                  >
                    <span
                      className="w-6 h-6 rounded-md shrink-0 shadow-2xs"
                      style={{ backgroundColor: tok.hex }}
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-mono font-bold text-slate-900 truncate">{tok.shortLabel}</p>
                      <p className="text-[11px] font-mono text-slate-500">{tok.hex}</p>
                    </div>
                  </div>
                ))}
                {(['VH', 'VL'] as const).map((chain) => {
                  const fr = FR_COLOR_MAP[chain];
                  return (
                    <div
                      key={chain}
                      className="p-2.5 rounded-xl border flex items-center gap-2.5 bg-white"
                      style={{ borderColor: fr.borderHex }}
                    >
                      <span
                        className="w-6 h-6 rounded-md shrink-0 shadow-2xs"
                        style={{ backgroundColor: fr.hexLight }}
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-mono font-bold text-slate-900 truncate">{chain} Framework</p>
                        <p className="text-[11px] font-mono text-slate-500">{fr.hexLight}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* ================================================================ */}
          {/* SECTION 04: FIVE-STAGE PARAMETERS & SLURM MONITOR */}
          {/* ================================================================ */}
          <section id="help-parameters" className="scroll-mt-20 tech-card rounded-2xl p-6 sm:p-7 space-y-5">
            <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-slate-200/85">
              <div>
                <p className="text-[11px] font-mono font-bold text-blue-700 tracking-wider">SECTION 04</p>
                <h2 className="studio-section-title text-lg sm:text-[19px] mt-0.5">
                  Five-Stage Compute Parameters, Preflight &amp; Slurm Monitor（五阶段参数与集群监控）
                </h2>
              </div>
              <SlidersHorizontal className="w-5 h-5 text-blue-600 shrink-0 mt-1" />
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse text-[12.5px]">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-700 font-bold">
                    <th className="py-2.5 px-3.5">阶段</th>
                    <th className="py-2.5 px-3.5">核心计算任务</th>
                    <th className="py-2.5 px-3.5">关键参数与默认建议（VHH / VHVL）</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-slate-700">
                  <tr>
                    <td className="py-2.5 px-3.5 font-mono font-bold text-blue-700 whitespace-nowrap">Stage 1</td>
                    <td className="py-2.5 px-3.5 font-semibold text-slate-900">组合探索与 AF3 双基线折叠</td>
                    <td className="py-2.5 px-3.5">
                      <code className="font-mono">run_type=k_point_explore</code>, <code className="font-mono">max_k=1</code>, <code className="font-mono">mode=all</code>。常规项目 1 阶单点（约 15–40 个 AF3 任务）即可精准训练 MBE 代理模型。
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3.5 font-mono font-bold text-blue-700 whitespace-nowrap">Stage 2</td>
                    <td className="py-2.5 px-3.5 font-semibold text-slate-900">MBE 多体展开重组与 CMC 初筛</td>
                    <td className="py-2.5 px-3.5">
                      VHH 默认 <code className="font-mono">max_vh=11, min_muts=3, max_muts=11</code>；VHVL 默认 <code className="font-mono">max_vh=7, max_vl=7, min_muts=1, max_muts=12</code>。结合高斯 K 甜点（<code className="font-mono">sweet_spot_k</code> / <code className="font-mono">sigma</code>）平衡人源化与亲和力。
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3.5 font-mono font-bold text-blue-700 whitespace-nowrap">Stage 3</td>
                    <td className="py-2.5 px-3.5 font-semibold text-slate-900">精英采样与 AlphaFold3 精修折叠</td>
                    <td className="py-2.5 px-3.5">
                      选取 Top N 精英组合执行高精度 AF3 折叠（支持 MSA 复用策略 <code className="font-mono">s3MsaStrategy</code> 提速），产出实测 <code className="font-mono">Stage3_CDR_RMSD</code>、各单环 RMSD 与 PDB 坐标。
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3.5 font-mono font-bold text-blue-700 whitespace-nowrap">Stage 4</td>
                    <td className="py-2.5 px-3.5 font-semibold text-slate-900">临床免疫原性与语言模型自然度</td>
                    <td className="py-2.5 px-3.5">
                      并行调度 <strong>NetMHCIIpan 4.x</strong>（HLA-DRB1 与预测 ADA 率）、<strong>ProGen2</strong>（序列困惑度）与 <strong>BioPhi OASis</strong>（人源 9-mer 覆盖率）。
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2.5 px-3.5 font-mono font-bold text-blue-700 whitespace-nowrap">Stage 5</td>
                    <td className="py-2.5 px-3.5 font-semibold text-slate-900">Dreamteam 帕累托终选与 Word 交付</td>
                    <td className="py-2.5 px-3.5">
                      按 <code className="font-mono">s5TopK</code> 筛选最终梯队，自动执行 <code className="font-mono">18_generate_word_report.py</code> 输出含高分辨率图表、三轨对齐与合成 FASTA 的 <code className="font-mono">*_Humanization_Report.docx</code>。
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl bg-slate-50/75 border border-slate-200 space-y-1.5">
                <p className="text-[13px] font-bold text-slate-950">提交前 6 项防坑自动体检（Preflight Checks）</p>
                <p className="text-[12.5px] text-slate-700 leading-relaxed">
                  提交前自动校验：① 5 行格式完整性；② 母本与人源化链长一致；③ 重名与 Slurm 8 字符 ID 冲突；④ 强制位点坐标与氨基酸真实性；⑤ Stage 2 突变上下限区间；⑥ Stage 1 预计 JSON 算力规模。存在警告或阻塞项时支持一键 <strong>Auto-Fix</strong> 修正参数。
                </p>
              </div>
              <div className="p-4 rounded-xl bg-slate-50/75 border border-slate-200 space-y-1.5">
                <p className="text-[13px] font-bold text-slate-950">Monitor 断点续跑与按阶段精准重跑</p>
                <p className="text-[12.5px] text-slate-700 leading-relaxed">
                  任务意外中断时选 <strong>0 · Smart Checkpoint Resume</strong> 即可跳过已完成阶段；若仅需调整终选名额 <code className="font-mono">top_k</code> 或重新出报告，点击 <strong>Resume / Tune</strong> 选择从 <strong>Stage 5</strong> 重跑，完整保留上游耗时数小时的 AF3 结构缓存，数分钟完成交付。
                </p>
              </div>
            </div>
          </section>

          {/* ================================================================ */}
          {/* SECTION 05: ALL 7 ANALYTICS CHARTS & COMPLETE METRICS GLOSSARY */}
          {/* ================================================================ */}
          <section id="help-analytics" className="scroll-mt-20 tech-card rounded-2xl p-6 sm:p-7 space-y-6">
            <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-slate-200/85">
              <div>
                <p className="text-[11px] font-mono font-bold text-blue-700 tracking-wider">SECTION 05</p>
                <h2 className="studio-section-title text-lg sm:text-[19px] mt-0.5">
                  Analytics: All 7 Interactive Charts &amp; Complete Metrics Dictionary（7 大图表与全量指标词典）
                </h2>
              </div>
              <BarChart3 className="w-5 h-5 text-blue-600 shrink-0 mt-1" />
            </div>

            {/* 7 Charts Compact Reference Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {[
                {
                  num: 'Chart 01',
                  name: 'Stage 3 Structural Fidelity（AF3 结构保真与界面/置信度散点）',
                  desc: 'X 轴为 AF3 Total CDR RMSD（Å，越低越好），Y 轴按体系自适应切换为 VHVL 的 AF3 Interface DockQ 或 VHH 的 AF3 pLDDT；一眼锁定左上角（低 CDR 偏移 + 高界面/折叠置信度）黄金候选。',
                },
                {
                  num: 'Chart 02',
                  name: 'Humanness vs. Predicted ADA Rate（人源化率与预测 ADA 风险）',
                  desc: 'X 轴 Total Germline Identity (%)，Y 轴临床 Predicted ADA Rate (%)；右下角代表“高人源化 + 低临床抗药抗体风险”的最优临床安全区，并与 0001/0002 双基线直连对照。',
                },
                {
                  num: 'Chart 03',
                  name: 'HLA-DRB1 Epitope Burden vs. Predicted ADA Rate（表位负荷与 ADA 关联）',
                  desc: '交叉核验 NetMHCIIpan 全局 HLA-DRB1 T 细胞表位总分（Global_DRB1_Score）与拟合临床 ADA 发生率，快速排查高表位负荷的隐性免疫原性风险。',
                },
                {
                  num: 'Chart 04',
                  name: 'HLA-DRB1 Epitope Burden vs. Germline Identity（去免疫原性与种系协同）',
                  desc: '对照 Global_DRB1_Score 与 Total Germline Identity (%)，辨识在提升人类种系一致性的同时真正剥离 MHC-II 强结合表位的候选梯队。',
                },
                {
                  num: 'Chart 05',
                  name: 'Back-Mutation Budget (K) Trade-Off（回复突变数 K 权衡双轴曲线）',
                  desc: '从 0002 全人源化基线 (K=0) 到 K=1..N 同步刻画最优 AF3 CDR RMSD（↓）与平均种系同源率（↑），支持交互式 K 档位开关与自动标定 Sweet-Spot K 拐点。',
                },
                {
                  num: 'Chart 06',
                  name: '6-Axis Multi-Objective Profile Radar（六维雷达全景对比）',
                  desc: '支持最多 5 个候选与 0001/0002 基线同屏归一化对比 6 大核心维度（CDR Fidelity、Interface DockQ / Fold pTM、AF3 pLDDT、Germline Identity、Low ADA Risk、ProGen2 Naturalness），悬停直读原始实测值。',
                },
                {
                  num: 'Chart 07',
                  name: 'Sub-Loop Fidelity Heatmap（亚区 CDR 环保真热图 · 双基线冻结）',
                  desc: '以全局统一色标逐环展示 CDR-H1/H2/H3（VHVL 同步含 L1/L2/L3），支持 All-Atom 与 Cα RMSD 一键切换；表头与 0001/0002 双基线行永久不透明冻结，滚动零透字，重点严防 CDR-H3 偏移。',
                },
              ].map((c) => (
                <div
                  key={c.num}
                  className={`p-3.5 rounded-xl bg-slate-50/75 border border-slate-200/85 space-y-1 ${
                    c.num === 'Chart 07' ? 'md:col-span-2' : ''
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-mono font-bold text-blue-700">{c.num}</span>
                    <span className="text-[13px] font-bold text-slate-950">{c.name}</span>
                  </div>
                  <p className="text-[12.5px] text-slate-700 leading-relaxed">{c.desc}</p>
                </div>
              ))}
            </div>

            {/* Interactive Searchable Metrics & UI Labels Dictionary */}
            <div className="space-y-3 pt-2 border-t border-slate-200">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-[15px] font-bold text-slate-950">
                    Metrics, CSV Columns &amp; UI Controls Dictionary（全量指标、列名与控件词典）
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    支持按中英文指标名、CSV 原始列名、方向或功能关键字实时检索（共收录 {METRICS_DICTIONARY.length} 项核心词条）。
                  </p>
                </div>
                <div className="relative w-full sm:w-72">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={glossarySearch}
                    onChange={(e) => setGlossarySearch(e.target.value)}
                    placeholder="搜索 RMSD / OASis / ADA / Overlay / SFTP..."
                    className="w-full pl-8 pr-3 py-1.5 text-[13px] bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                  />
                </div>
              </div>

              {/* Category Filter Strip */}
              <div className="flex flex-wrap items-center gap-1.5">
                {glossaryCategories.map((cat) => {
                  const active = glossaryCat === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setGlossaryCat(cat)}
                      className={`px-2.5 py-1 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300 hover:text-blue-700'
                      }`}
                    >
                      {cat === 'ALL' ? `All (${METRICS_DICTIONARY.length})` : cat}
                    </button>
                  );
                })}
              </div>

              {/* Dictionary Cards */}
              {filteredGlossary.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500 bg-slate-50 rounded-xl border border-slate-200">
                  未匹配到相关词条，请尝试更换关键字或切换为 All 分类。
                </div>
              ) : (
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden bg-white">
                  {filteredGlossary.map((item) => (
                    <div key={`${item.category}-${item.uiLabel}`} className="p-4 space-y-1.5 hover:bg-slate-50/60 transition-colors">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="flex flex-wrap items-baseline gap-2">
                          <span className="text-[13.5px] font-bold text-slate-950">{item.uiLabel}</span>
                          <code className="text-[11.5px] font-mono text-blue-800 bg-blue-50/80 px-1.5 py-0.5 rounded border border-blue-100">
                            {item.csvCol}
                          </code>
                        </div>
                        <span className="text-[11.5px] font-mono font-semibold text-emerald-800 whitespace-nowrap">
                          {item.direction}
                        </span>
                      </div>
                      <p className="text-[12.5px] text-slate-700 leading-relaxed">{item.meaning}</p>
                      <p className="text-[12px] text-slate-600 leading-relaxed">
                        <strong className="text-slate-800">工程判读建议：</strong>
                        {item.usage}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* ================================================================ */}
          {/* SECTION 06: 3D MULTI-STRUCTURE, SEQUENCE DRAWER & WORD VIEWER */}
          {/* ================================================================ */}
          <section id="help-visualizers" className="scroll-mt-20 tech-card rounded-2xl p-6 sm:p-7 space-y-5">
            <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-slate-200/85">
              <div>
                <p className="text-[11px] font-mono font-bold text-blue-700 tracking-wider">SECTION 06</p>
                <h2 className="studio-section-title text-lg sm:text-[19px] mt-0.5">
                  Multi-Structure 3D Superposition, 3-Track Sequence &amp; Word Viewer（多结构 3D 与报告审阅）
                </h2>
              </div>
              <Box className="w-5 h-5 text-blue-600 shrink-0 mt-1" />
            </div>

            <div className="space-y-4">
              {/* 3D Superposition Guide */}
              <div className="p-4 rounded-xl bg-gradient-to-br from-slate-50/90 to-sky-50/40 border border-slate-200 space-y-2.5">
                <div className="flex items-center gap-2">
                  <Box className="w-4 h-4 text-blue-600" />
                  <h3 className="text-[14.5px] font-bold text-slate-950">
                    4-Tier 3D 多结构叠合与科研可视化工作室（v2.1 全新升级）
                  </h3>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[12.5px] text-slate-700 leading-relaxed">
                  <ul className="space-y-1.5 list-disc pl-4">
                    <li><strong>四层解耦 60fps 渲染引擎</strong>：将模型几何、样式着色、分子表面网格/材质及标注测距完全解耦。调节配色、透明度、CDR 侧链与表面透明度时零 PDB 重解析、零视角跳动、零重算网格。</li>
                    <li><strong>一键科研预设与单结构独立控制</strong>：顶部提供 <strong>Standard / CDR-H3 Rotamers / AF3 QA / Hydrophobic</strong> 四套一键场景预设；每个叠加结构支持独立的 <code className="font-mono">CDR / Chain / pLDDT</code> 着色、<code className="font-mono">Ribbon / Tube / Line</code> 样式、分链调色、<strong>Solo (S)</strong> 独显与 <strong>Dim FR</strong> 骨架虚化。</li>
                    <li><strong>任意 2+ 结构叠加与 Set Ref</strong>：通过 <strong className="font-mono text-blue-700">+ Overlay</strong> 或 <strong>Upload .pdb</strong> 自由叠加多个结构（即使离线无远程 AF3 PDB 也可独立加载本地 PDB），点击 <strong>Set Ref</strong> 即时切换 Kabsch 叠合锚点并重算 FR / CDR Cα RMSD。</li>
                  </ul>
                  <ul className="space-y-1.5 list-disc pl-4">
                    <li><strong>CDR Sticks Studio &amp; CDR Palette</strong>：支持 <code className="font-mono">By CDR Loop / By Structure / CPK / AF3 pLDDT / Custom</code> 五种侧链配色模式，提供 CDR-H1–L3 逐环显隐开关、自定义颜色（同步至主链飘带与下方 RMSD 卡片）、<strong>Sidechain / All Atoms</strong> 切换、<strong>N/O/S CPK</strong> 杂原子色及粗细控制。</li>
                    <li><strong>分子表面（SES）与独立接触口袋</strong>：支持 Paratope（CDR 区）/ 全结构半透明溶剂可及表面（Kyte-Doolittle 疏水性、By CDR、By Structure、AF3 pLDDT），用于排查聚集疏水斑块；<strong>4.5 Å Pocket</strong> 与 <strong>Labels</strong> 均独立开关。</li>
                    <li><strong>跨结构 3D 测距、钉选标签与快捷镜头 HUD</strong>：开启 <strong>Measure Å</strong> 可跨结构点击任意两原子测量空间距离；常规模式单击原子可固定/取消 3D 标签；画布右上角提供 <strong>Paratope / 90° / Fit / Expand</strong> 快捷悬浮栏，支持 <strong>Esc</strong> 逐级退出。</li>
                  </ul>
                </div>
              </div>

              {/* 3-Track Sequence & Word Report Viewer */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-xl bg-white border border-slate-200 space-y-2">
                  <div className="flex items-center gap-2">
                    <Dna className="w-4 h-4 text-blue-600" />
                    <h3 className="text-[14px] font-bold text-slate-950">3-Track Sequence Drawer（三轨序列对比抽屉）</h3>
                  </div>
                  <p className="text-[12.5px] text-slate-700 leading-relaxed">
                    在候选表点击任意行或序列按钮，即可展开 <strong>0001 Parental / 0002 Humanized / Candidate</strong> 三轨逐位对照视图：高亮标出所有回复突变位点、Vernier 支撑位点与 CDR1–3 边界，一键导出该分子的 VH/VL FASTA 序列。
                  </p>
                </div>

                <div className="p-4 rounded-xl bg-white border border-slate-200 space-y-2">
                  <div className="flex items-center gap-2">
                    <FileText className="w-4 h-4 text-blue-600" />
                    <h3 className="text-[14px] font-bold text-slate-950">Word Report Online Viewer（5 级大纲在线阅览器）</h3>
                  </div>
                  <p className="text-[12.5px] text-slate-700 leading-relaxed">
                    直接解析远程或本地拖入的 <code className="font-mono">*_Humanization_Report.docx</code>：左侧自动生成 <strong>5 级层级大纲</strong>支持锚点平滑跳转，顶部支持全文关键词搜索与高亮定位，原生还原表格、高清配图与等宽三轨对齐矩阵；下载通道经 SFTP/分块 Base64 校验确保文件完整无损。
                  </p>
                </div>
              </div>
            </div>
          </section>

          {/* ================================================================ */}
          {/* SECTION 07: CANDIDATE CURATION, LOSSLESS SYNC & EXPORT */}
          {/* ================================================================ */}
          <section id="help-curation" className="scroll-mt-20 tech-card rounded-2xl p-6 sm:p-7 space-y-5">
            <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-slate-200/85">
              <div>
                <p className="text-[11px] font-mono font-bold text-blue-700 tracking-wider">SECTION 07</p>
                <h2 className="studio-section-title text-lg sm:text-[19px] mt-0.5">
                  Candidate Curation, Atomic Backup &amp; Report Regeneration（候选精修与无损重绘）
                </h2>
              </div>
              <ShieldCheck className="w-5 h-5 text-blue-600 shrink-0 mt-1" />
            </div>

            <div className="space-y-3 text-[13px] text-slate-700 leading-relaxed">
              <div className="p-4 rounded-xl bg-emerald-50/60 border border-emerald-200/85 space-y-1.5">
                <p className="font-bold text-emerald-950 flex items-center gap-1.5">
                  <Lock className="w-4 h-4 text-emerald-700" />
                  双基线永久置顶与不可删保护（Mandatory Baseline Pinning）
                </p>
                <p>
                  <code className="font-mono font-semibold text-slate-900">0001 Parental</code> 与{' '}
                  <code className="font-mono font-semibold text-slate-900">0002 Humanized_Original</code> 在所有排序、筛选、搜索与批量删减操作中均强制冻结于第 #1–#2 行并禁用删除，确保下游{' '}
                  <code className="font-mono">18_generate_word_report.py</code> 的三向对照表、热图差值与基线折线严格准确。
                </p>
              </div>

              <ul className="space-y-2 list-disc pl-5">
                <li>
                  <strong>在线勾选精简 / 本地 CSV 覆盖</strong>：在 Analytics 候选表中勾选需剔除的高风险候选并移除，或上传外部审校后的 <code className="font-mono">*_top_dreamteam_report.csv</code> 覆盖，所有未展示列均完整无损保留。
                </li>
                <li>
                  <strong>自动原档备份与一键回滚</strong>：首次向远程覆盖写回精简 CSV 前，后端自动将原始未改动文件备份为 <code className="font-mono">*_top_dreamteam_report.orig.csv</code>，随时可一键恢复原始全量候选名单。
                </li>
                <li>
                  <strong>一键重绘 Word 与合成 FASTA</strong>：点击 <strong>Sync CSV &amp; Regenerate Word</strong> 后，远程自动运行脚本 18 按新梯队重新生成 Word 报告与基因合成序列文件，无需重跑 Stage 1–4 算力任务。
                </li>
              </ul>
            </div>
          </section>

          {/* ================================================================ */}
          {/* SECTION 08: TROUBLESHOOTING & FAQ */}
          {/* ================================================================ */}
          <section id="help-faq" className="scroll-mt-20 tech-card rounded-2xl p-6 sm:p-7 space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-slate-200/85">
              <div>
                <p className="text-[11px] font-mono font-bold text-blue-700 tracking-wider">SECTION 08</p>
                <h2 className="studio-section-title text-lg sm:text-[19px] mt-0.5">
                  Troubleshooting &amp; Frequently Asked Questions（常见问题与排障指南）
                </h2>
              </div>
              <Wrench className="w-5 h-5 text-blue-600 shrink-0 mt-1" />
            </div>

            <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden bg-white">
              {[
                {
                  q: '经 JumpServer 堡垒机预览或下载较大 Word (.docx) 报告时耗时较长或偶发网络波动怎么办？',
                  a: '系统已内置 SFTP + 256 KB 分块 Base64 自动回退与 ZIP 完整性校验，且后端具备短时解析缓存。若首次拉取遇瞬时网络中断，页面会清晰展示报错详情并提供 Retry Loading Preview 按钮（不再无限死循环重试）；点击重试即可快速恢复，也可以直接在 Word 标签页上传本地已下载的 .docx 进行离线秒开预览。',
                },
                {
                  q: '为什么 0001 Parental 和 0002 Humanized_Original 无法勾选删除？',
                  a: '这两个分子是全链路对比与下游 18_generate_word_report.py 计算差值（ΔRMSD、ΔGermline、三轨对齐基准）的必需锚点。强制冻结置顶与禁删机制可避免误删导致 Word 重绘失败。',
                },
                {
                  q: '离线只上传了 CSV 文件，可以查看 3D 叠合结构吗？',
                  a: '可以。在 3D Superposition 面板顶部点击 Upload .pdb 即可直接加载本地 AlphaFold3 或晶体结构 .pdb 文件，并支持同时上传多个结构执行自由叠合、Set Ref 参考切换与分链自定义着色。',
                },
                {
                  q: '如何快速修改最终交付的候选数量（例如从 Top 10 改为 Top 15）而不浪费已跑完的 AlphaFold3 算力？',
                  a: '前往 Monitor 页面，找到对应靶点点击 Resume / Tune，将入口阶段设为 Stage 5（保留 S1–S4），调大 Stage 5 的 top_k 后点击 Save & Launch Now，数分钟内即可生成新的终选名单与 Word 报告。',
                },
                {
                  q: 'VHH 与 VHVL 两种抗体在界面上有哪些自动差异化适配？',
                  a: '系统根据输入序列是否含 VL 块（或结果表是否存在有效轻链列）自动识别格式：VHH 自动隐藏轻链 CDR-L1/L2/L3、VL 突变数、VH–VL 夹角与 DockQ 指标，并默认启用 VHH 专属 Stage 2 突变区间（max_vh=11, min_muts=3）；VHVL 则完整启用双链指标与双链色标。',
                },
              ].map((faq) => (
                <div key={faq.q} className="p-4 space-y-1.5">
                  <p className="text-[13.5px] font-bold text-slate-950 flex items-start gap-2">
                    <HelpCircle className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                    <span>{faq.q}</span>
                  </p>
                  <p className="text-[12.5px] text-slate-700 leading-relaxed pl-6">{faq.a}</p>
                </div>
              ))}
            </div>
          </section>

          {/* ================================================================ */}
          {/* SECTION 09: VERSION HISTORY & RELEASE NOTES */}
          {/* ================================================================ */}
          <section id="help-changelog" className="scroll-mt-20 tech-card rounded-2xl p-6 sm:p-7 space-y-5">
            <div className="flex items-start justify-between gap-3 pb-3.5 border-b border-slate-200/85">
              <div>
                <p className="text-[11px] font-mono font-bold text-blue-700 tracking-wider">SECTION 09</p>
                <h2 className="studio-section-title text-lg sm:text-[19px] mt-0.5">
                  Version History &amp; Release Notes（全局版本演进记录）
                </h2>
              </div>
              <History className="w-5 h-5 text-blue-600 shrink-0 mt-1" />
            </div>

            <div className="space-y-4">
              {CHANGELOG.map((entry, idx) => (
                <div
                  key={entry.version}
                  className={`p-4 sm:p-5 rounded-xl border ${
                    idx === 0
                      ? 'bg-gradient-to-br from-blue-50/55 via-white to-sky-50/40 border-blue-200/90'
                      : 'bg-white border-slate-200/90'
                  } space-y-3`}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2 border-b border-slate-200/75">
                    <div className="flex flex-wrap items-baseline gap-2.5">
                      <span className="text-sm font-mono font-extrabold text-blue-700">{entry.version}</span>
                      <h3 className="text-[14.5px] font-bold text-slate-950">{entry.title}</h3>
                    </div>
                    <span className="text-xs font-mono text-slate-500 tabular-nums">{entry.date}</span>
                  </div>
                  <ul className="space-y-2">
                    {entry.items.map((it, i) => {
                      const tagCls =
                        it.type === 'Added'
                          ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                          : it.type === 'Improved'
                            ? 'text-blue-800 bg-blue-50 border-blue-200'
                            : 'text-amber-800 bg-amber-50 border-amber-200';
                      return (
                        <li key={i} className="flex items-start gap-2.5 text-[12.5px] text-slate-700 leading-relaxed">
                          <span
                            className={`px-1.5 py-0.5 text-[10.5px] font-mono font-bold rounded border shrink-0 mt-0.5 ${tagCls}`}
                          >
                            {it.type}
                          </span>
                          <span>{it.text}</span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
