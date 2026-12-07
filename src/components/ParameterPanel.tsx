import React, { useState } from 'react';
import { ChevronDown, ChevronRight, Download, RotateCcw, Upload } from 'lucide-react';
import { S1Mode, S1RunType, S3MsaStrategy, TargetPipelineParams } from '../types';
import InfoTooltip, { InfoTooltipProps } from './InfoTooltip';

interface ParameterPanelProps {
  title: string;
  subtitle?: string;
  params: TargetPipelineParams;
  basePreset?: TargetPipelineParams;
  isVhh: boolean;
  onChange: (patch: Partial<TargetPipelineParams>) => void;
  onReset?: () => void;
  onExportJson?: () => void;
  onImportJson?: (file: File) => void;
  compact?: boolean;
}

function NumberField({
  label,
  tooltip,
  value,
  onChange,
  min,
  max,
  step = 1,
  overridden,
  nullable = false,
  placeholder,
}: {
  label: string;
  tooltip: Omit<InfoTooltipProps, 'size' | 'className'>;
  value: number | null;
  onChange: (val: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  overridden?: boolean;
  nullable?: boolean;
  placeholder?: string;
}) {
  return (
    <label className="block space-y-1.5">
      <div className="flex items-center justify-between gap-1.5">
        <span className={`text-[13px] font-semibold truncate ${overridden ? 'text-blue-700' : 'text-slate-800'}`}>
          {label}
          {overridden ? ' *' : ''}
        </span>
        <InfoTooltip {...tooltip} />
      </div>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={value === null || value === undefined ? '' : value}
        placeholder={placeholder ?? (nullable ? 'No limit' : '')}
        onChange={(e) => {
          const raw = e.target.value.trim();
          if (raw === '') {
            if (nullable) onChange(null);
            return;
          }
          const num = Number(raw);
          if (Number.isFinite(num)) onChange(num);
        }}
        className={`w-full px-3 py-2 text-[13px] font-mono tabular-nums text-slate-950 bg-white border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 transition-colors ${
          overridden ? 'border-blue-400 bg-blue-50/35' : 'border-slate-300'
        }`}
      />
    </label>
  );
}

export default function ParameterPanel({
  title,
  subtitle,
  params,
  basePreset,
  isVhh,
  onChange,
  onReset,
  onExportJson,
  onImportJson,
  compact = false,
}: ParameterPanelProps) {
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    stage1: true,
    stage2: true,
    stage2cmc: false,
    stage3: true,
    stage4: false,
    stage5: true,
  });

  const toggle = (key: string) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const isOverridden = <K extends keyof TargetPipelineParams>(key: K): boolean => {
    if (!basePreset) return false;
    return params[key] !== basePreset[key];
  };

  const overrideCount = basePreset
    ? (Object.keys(params) as Array<keyof TargetPipelineParams>).filter((k) => params[k] !== basePreset[k]).length
    : 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200">
        <div>
          <h3 className="text-[15px] font-bold text-slate-950">{title}</h3>
          {subtitle && (
            <p className="text-[13px] text-slate-600 mt-0.5">
              {subtitle}
              {basePreset && overrideCount > 0 && (
                <span className="ml-2 text-blue-700 font-semibold font-mono tabular-nums">
                  · {overrideCount} overridden
                </span>
              )}
            </p>
          )}
        </div>
        <div className="flex items-center gap-2">
          {onImportJson && (
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0">
              <Upload className="w-3.5 h-3.5" />
              Import JSON
              <input
                type="file"
                accept=".json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onImportJson(f);
                  e.target.value = '';
                }}
              />
            </label>
          )}
          {onExportJson && (
            <button
              type="button"
              onClick={onExportJson}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export JSON
            </button>
          )}
          {onReset && (
            <button
              type="button"
              onClick={onReset}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {basePreset ? 'Reset to Preset' : 'Reset Defaults'}
            </button>
          )}
        </div>
      </div>

      {/* Stage 1 */}
      <div className="border-b border-slate-200 pb-4">
        <button
          type="button"
          onClick={() => toggle('stage1')}
          className="w-full flex items-center justify-between text-left py-1.5 cursor-pointer"
        >
          <span className="text-[14px] font-bold text-slate-950 flex items-center gap-2">
            {openSections.stage1 ? <ChevronDown className="w-4 h-4 text-blue-600" /> : <ChevronRight className="w-4 h-4 text-slate-500" />}
            01. Stage 1 — Combinatorial Exploration &amp; AF3 Baseline
          </span>
          <span className="text-xs font-mono font-medium text-slate-600 tabular-nums">
            {params.s1RunType} · max_k={params.s1MaxK} · mode={params.s1Mode}
          </span>
        </button>

        {openSections.stage1 && (
          <div className={`grid ${compact ? 'grid-cols-2' : 'grid-cols-2 md:grid-cols-3'} gap-4 mt-3.5`}>
            <label className="block space-y-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <span className={`text-[13px] font-semibold ${isOverridden('s1RunType') ? 'text-blue-700' : 'text-slate-800'}`}>
                  Run Type{isOverridden('s1RunType') ? ' *' : ''}
                </span>
                <InfoTooltip
                  title="Stage 1 探索模式 (--run_type)"
                  meaning="决定第一阶段如何生成初始回复突变体库，用于 AlphaFold3 建模并训练第二阶段的 MBE 多体展开代理模型。"
                  method="• k_point_explore：穷举 1~max_k 阶单点/双点突变，为 MBE 提供最完整的能量加和与上位性基线。\n• single：仅做单点突变扫描。\n• combination：对所有候选位点做全组合笛卡尔展开（易爆炸）。\n• single_combination：仅针对用户指定的精选位点文件做组合。"
                  recommended="常规人源化项目强烈建议使用 k_point_explore（默认）；若仅验证少量人工指定位点，可选 single_combination。"
                  formula="--run_type k_point_explore | single | combination | single_combination"
                />
              </div>
              <select
                value={params.s1RunType}
                onChange={(e) => onChange({ s1RunType: e.target.value as S1RunType })}
                className="w-full px-3 py-2 text-[13px] font-mono text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              >
                <option value="k_point_explore">k_point_explore (1..k sweep)</option>
                <option value="single">single (single-point scan)</option>
                <option value="combination">combination (full cartesian)</option>
                <option value="single_combination">single_combination (custom sites)</option>
              </select>
            </label>

            <label className="block space-y-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <span className={`text-[13px] font-semibold ${isOverridden('s1Mode') ? 'text-blue-700' : 'text-slate-800'}`}>
                  Site Scope{isOverridden('s1Mode') ? ' *' : ''}
                </span>
                <InfoTooltip
                  title="突变位点扫描范围 (--mode)"
                  meaning="筛选比对文件第 3 行差异符号（“+”表示强差异，“.”表示保守差异）中，哪些位置进入 Stage 1 突变候选池。"
                  method="• all：纳入全链所有 + 与 . 差异位点（不遗漏任何 FR 区或远端变构位点）。\n• both：仅纳入 Vernier 区及 CDR/Vernier 前后 ±3 aa 范围内的 + 与 . 位点。\n• dot / plus：仅在关键区内保留对应符号位点。"
                  recommended="默认推荐 all（最稳妥，且可确保您锁定的强制回复突变位点不会被过滤）；若差异位点超过 35 个且想压缩算力，可改用 both。"
                  formula="--mode all | both | dot | plus"
                  note="若锁定了强制回复突变位点，请务必保持 all 以免关键位点在第一阶段被提前滤除。"
                />
              </div>
              <select
                value={params.s1Mode}
                onChange={(e) => onChange({ s1Mode: e.target.value as S1Mode })}
                className="w-full px-3 py-2 text-[13px] font-mono text-slate-950 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              >
                <option value="all">all (all + and . diffs)</option>
                <option value="both">both (key regions + and .)</option>
                <option value="dot">dot (key regions . only)</option>
                <option value="plus">plus (key regions + only)</option>
              </select>
            </label>

            <NumberField
              label="Max Exploration Order"
              value={params.s1MaxK}
              min={1}
              max={5}
              overridden={isOverridden('s1MaxK')}
              onChange={(v) => v !== null && onChange({ s1MaxK: v })}
              tooltip={{
                title: 'Stage 1 最大探索阶数 (--max_k)',
                meaning: '当 run_type=k_point_explore 时，Stage 1 穷举并送入 AF3 折叠的最大突变阶数。',
                method: 'max_k=1 仅跑所有单点突变（数量约 N+2，MBE 一阶加和）；max_k=2 会额外加入所有两两双点组合（数量按 C(N,2) 平方级增长），用于捕捉强耦合上位性。',
                recommended: '• 常规项目（VHH & VHVL）：强烈建议 1（单点约 15–40 个任务，数分钟完成，MBE 拟合已足够精准）。\n• 难靶点深度精修（差异位点 N ≤ 20）：可尝试 2（约 150–210 个 AF3 任务）。\n• 不建议设为 ≥ 3，否则组合数会瞬间爆炸。',
                formula: '预计 JSON 数 ≈ 2 + Σ C(N, k), k=1..max_k',
              }}
            />

            <NumberField
              label="Per-Chain Combo Cap"
              value={params.s1Limit}
              min={10}
              max={100000}
              overridden={isOverridden('s1Limit')}
              onChange={(v) => v !== null && onChange({ s1Limit: v })}
              tooltip={{
                title: '单链最大组合上限 (--limit)',
                meaning: '在 single 或 combination 运行模式下，对单条链生成的突变组合数量设置硬性熔断上限，防止输入位点过多导致磁盘和集群任务过载。',
                method: 'k_point_explore 模式下按 max_k 自动计算，该参数主要作为安全上限兜底。',
                recommended: '建议值：500（默认）；若在 combination 模式下做大规模探索，可适当上调至 1000–2000。',
                formula: '--limit 500',
              }}
            />

            <NumberField
              label="Analysis CPU Threads"
              value={params.threads}
              min={1}
              max={256}
              overridden={isOverridden('threads')}
              onChange={(v) => v !== null && onChange({ threads: v })}
              tooltip={{
                title: '并行分析 CPU 线程数 (--threads)',
                meaning: '分配给结构解析与组合评估模块的并行 CPU 线程数，用于加速 CDR RMSD、DockQ 及 MBE 组合打分。',
                method: '线程数越高，数万级 MBE 组合打分与 CIF 结构对齐越快，但不可超过当前运行节点的物理核数。',
                recommended: '建议值：32–64（默认 64，适配常见 64/128 核集群节点）；若在低配登录节点运行，建议降为 16–32。',
                formula: '--threads 64',
              }}
            />

            <NumberField
              label="Baseline MSA CPUs"
              value={params.baselineCpus}
              min={2}
              max={128}
              overridden={isOverridden('baselineCpus')}
              onChange={(v) => v !== null && onChange({ baselineCpus: v })}
              tooltip={{
                title: '双基线 MSA 分配核数 (BASELINE_CPUS)',
                meaning: '提交 Parental_Murine（母本）与 Humanized_Original（原始人源化）双基线 CPU MSA 作业时申请的 Slurm 核数。',
                method: '直接写入 sbatch --cpus-per-task 参数，决定了 Stage 1 起步阶段多序列比对搜索的耗时。',
                recommended: '建议值：16（默认，兼顾排队速度与比对效率）；若 CPU 分区空闲，可设为 24 或 32 加速。',
                formula: 'sbatch -p <CPU_PARTITION> --cpus-per-task=<N>',
              }}
            />
          </div>
        )}
      </div>

      {/* Stage 2 */}
      <div className="border-b border-slate-200 pb-4">
        <button
          type="button"
          onClick={() => toggle('stage2')}
          className="w-full flex items-center justify-between text-left py-1.5 cursor-pointer"
        >
          <span className="text-[14px] font-bold text-slate-950 flex items-center gap-2">
            {openSections.stage2 ? <ChevronDown className="w-4 h-4 text-blue-600" /> : <ChevronRight className="w-4 h-4 text-slate-500" />}
            02. Stage 2 — MBE Many-Body Expansion &amp; Pareto Recombination
          </span>
          <span className="text-xs font-mono font-medium text-slate-600 tabular-nums">
            VH≤{params.s2MaxVh} · VL≤{params.s2MaxVl} · K={params.s2MinMuts}–{params.s2MaxMuts}
          </span>
        </button>

        {openSections.stage2 && (
          <div className="space-y-3 mt-3">
            <div className={`grid ${compact ? 'grid-cols-2' : 'grid-cols-2 md:grid-cols-4'} gap-3.5`}>
              <NumberField
                label="Max VH Mutations"
                value={params.s2MaxVh}
                min={0}
                max={40}
                overridden={isOverridden('s2MaxVh')}
                onChange={(v) => v !== null && onChange({ s2MaxVh: v })}
                tooltip={{
                  title: 'VH / VHH 链最大回复突变数 (--max_vh)',
                  meaning: '限制 Stage 2 重组生成的任意候选分子中，重链（或 VHH 单域链）最多允许引入的回复突变数量。',
                  method: '组合引擎会过滤掉 VH 突变数超过此上限的组合。注意：必须大于等于您锁定的强制 VH 位点总数，否则所有组合会被清空！',
                  recommended: '• VHH 纳米抗体建议值：9–12（默认 11，因单链需承担全部亲水性与框架支撑）。\n• VHVL 双链抗体建议值：5–8（默认 7，保证较高人源化率）。',
                  formula: '--max_vh (VHH默认 11 | VHVL默认 7)',
                }}
              />
              <NumberField
                label="Max VL Mutations"
                value={params.s2MaxVl}
                min={0}
                max={40}
                overridden={isOverridden('s2MaxVl')}
                onChange={(v) => v !== null && onChange({ s2MaxVl: v })}
                tooltip={{
                  title: 'VL 轻链最大回复突变数 (--max_vl)',
                  meaning: '限制 Stage 2 重组候选分子中，轻链（VL）最多允许引入的回复突变数量。',
                  method: '与 --max_vh 共同约束双链回复突变比例，防止突变过度集中在单条链上导致局部免疫原性升高。',
                  recommended: isVhh
                    ? '• VHH 纳米抗体：固定保持 1（无 VL 链，该值占位即可）。'
                    : '• VHVL 双链抗体建议值：5–8（默认 7）；若 VL 框架与人源种系非常接近，可收紧至 4–5。',
                  formula: '--max_vl (VHH默认 1 | VHVL默认 7)',
                }}
              />
              <NumberField
                label="Min Total Mutations"
                value={params.s2MinMuts}
                min={1}
                max={40}
                overridden={isOverridden('s2MinMuts')}
                onChange={(v) => v !== null && onChange({ s2MinMuts: v })}
                tooltip={{
                  title: '总回复突变数下限 (--min_muts)',
                  meaning: '设定 Stage 2 探索的最小总突变数 K（VH+VL 合计）。低于此值的组合不参与帕累托挑选。',
                  method: '在明确需要若干强制骨架/Vernier 位点回复的项目中，提高下限可避免把算力浪费在构象已塌陷的低 K 变体上。',
                  recommended: '• VHH 建议值：3–5（默认 3；若锁定了 N 个强制位点，建议设为 ≥ N）。\n• VHVL 建议值：1–3（默认 1，完整覆盖从极高人源化到稳健构象的梯度）。',
                  formula: '--min_muts (VHH默认 3 | VHVL默认 1)',
                }}
              />
              <NumberField
                label="Max Total Mutations"
                value={params.s2MaxMuts}
                min={1}
                max={40}
                overridden={isOverridden('s2MaxMuts')}
                onChange={(v) => v !== null && onChange({ s2MaxMuts: v })}
                tooltip={{
                  title: '总回复突变数上限 (--max_muts)',
                  meaning: '设定 Stage 2 重组允许的最大总突变数 K（VH+VL 合计），用于平衡“CDR 构象保真度”与“人源化率（Germline %）”。',
                  method: '必须 ≤ max_vh + max_vl（VHH 时 ≤ max_vh），且 ≥ min_muts。',
                  recommended: '• VHH 建议值：10–12（默认 11）。\n• VHVL 建议值：10–14（默认 12）；若对人源化率要求极严（如 ≥ 88%），可收紧至 8–10。',
                  formula: '--max_muts (VHH默认 11 | VHVL默认 12)',
                }}
              />
              <NumberField
                label="S2 Candidate Pool"
                value={params.s2MaxClinicalCandidates}
                min={10}
                max={5000000}
                step={1000}
                overridden={isOverridden('s2MaxClinicalCandidates')}
                onChange={(v) => v !== null && onChange({ s2MaxClinicalCandidates: v })}
                tooltip={{
                  title: 'Stage 2 候选池规模 (--max_clinical_candidates)',
                  meaning: '控制 MBE 多体展开与高斯分桶后，最多导出多少个候选变体进入评估池及下游精选。',
                  method: '数值越大覆盖的多样性越广，后续精英筛选的可选空间越大；但过高会增加结果表体积与筛选耗时。',
                  recommended: '建议值：150000（默认，兼容大规模 MBE 探索）；常规中小型突变空间也可设为 20000–50000。',
                  formula: '--max_clinical_candidates 150000',
                }}
              />
              <NumberField
                label="Sweet-Spot Center K"
                value={params.s2SweetSpotK}
                min={-1}
                max={30}
                overridden={isOverridden('s2SweetSpotK')}
                onChange={(v) => v !== null && onChange({ s2SweetSpotK: v })}
                tooltip={{
                  title: 'Stage 2 高斯甜蜜点中心 K (--sweet_spot_k)',
                  meaning: '指定高斯配额分配曲线的中心突变深度 K，决定 Stage 2 将最多配额倾斜给哪个突变数量区间。',
                  method: '设为 -1 时，系统会根据帕累托拐点自动推算“最少突变换取最大 RMSD 改善”的甜蜜点 K；手动指定正整数则强制以该 K 为中心分配名额。',
                  recommended: '强烈建议保持 -1（自动检测）；仅在您明确希望聚焦某特定突变数（例如 K=6）时再手动填写。',
                  formula: '--sweet_spot_k -1 (自动) 或 正整数',
                }}
              />
              <NumberField
                label="Gaussian Sigma (σ)"
                value={params.s2GaussianSigma}
                min={0.1}
                max={20}
                step={0.1}
                overridden={isOverridden('s2GaussianSigma')}
                onChange={(v) => v !== null && onChange({ s2GaussianSigma: v })}
                tooltip={{
                  title: 'Stage 2 高斯分布宽度 (--gaussian_sigma)',
                  meaning: '控制以 sweet_spot_k 为中心向相邻 K 值桶扩散的配额宽度（标准差 σ）。',
                  method: 'σ 越小，候选名额越高度集中在甜蜜点 K 附近；σ 越大，各个 K 值阶梯分配越均匀。',
                  recommended: '建议值：2.0（默认，兼顾核心甜蜜点与邻近 K±2 梯度）；想广撒网探索全 K 范围可调至 3.0–4.0。',
                  formula: '--gaussian_sigma 2.0',
                }}
              />
              <NumberField
                label="AF3 Score Floor"
                value={params.s2MinAf3Score}
                min={0}
                max={1}
                step={0.05}
                overridden={isOverridden('s2MinAf3Score')}
                onChange={(v) => v !== null && onChange({ s2MinAf3Score: v })}
                tooltip={{
                  title: 'Stage 2 最低结构分阈值 (--min_af3_score)',
                  meaning: '过滤 Stage 1/2 中预测结构打分过低的噪音变体的硬性底线（0–1 归一化分值）。',
                  method: '低于该阈值的劣质构象会被直接剔除，不占用下游名额。',
                  recommended: '建议值：0.1（默认，仅剔除明显异常构象）；若候选库极多且想提高门槛，可设为 0.3–0.5。',
                  formula: '--min_af3_score 0.1',
                }}
              />
              <NumberField
                label="Monte Carlo OOM Cap"
                value={params.s2McLimit}
                min={10000}
                max={500000000}
                step={1000000}
                overridden={isOverridden('s2McLimit')}
                onChange={(v) => v !== null && onChange({ s2McLimit: v })}
                tooltip={{
                  title: '防内存溢出蒙特卡洛阈值 (--mc_limit)',
                  meaning: '当理论组合空间规模超过此阈值时，组合引擎自动从精确穷举切换为蒙特卡洛随机抽样，防止服务器内存溢出（OOM Kill）。',
                  method: '在 128GB 以上大内存节点上可适当调高；内存紧张时应适当调低。',
                  recommended: '建议值：15,000,000（默认，安全适配 64–256GB 内存节点）；若节点内存 ≤ 32GB 建议降至 5,000,000。',
                  formula: '--mc_limit 15000000',
                }}
              />
            </div>

            {/* Collapsible CMC filters */}
            <div className="pt-2">
              <button
                type="button"
                onClick={() => toggle('stage2cmc')}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                {openSections.stage2cmc ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                CMC Developability Guardrails (N-Glycosylation, Instability Index, Isoelectric Point pI)
              </button>

              {openSections.stage2cmc && (
                <div className="mt-3 space-y-3 pl-4 border-l border-slate-200">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={params.s2DisableGlycoFilter}
                      onChange={(e) => onChange({ s2DisableGlycoFilter: e.target.checked })}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                    <span>Disable N-glycosylation motif rejection (--disable_glyco_filter)</span>
                    <InfoTooltip
                      title="N-糖基化风险位点过滤 (--disable_glyco_filter)"
                      meaning="默认情况下（未勾选），系统会自动淘汰因突变新引入 N-X-S/T（X≠P）N-糖基化基序的变体，避免成药性与异质性风险。"
                      method="勾选此项将关闭该过滤规则，允许含潜在 N-糖基化位点的候选序列保留。"
                      recommended="强烈建议保持【不勾选】（开启过滤）；仅当母本 CDR 本身含天然糖基化位点且不可移除时，才考虑勾选关闭。"
                      formula="--disable_glyco_filter"
                    />
                  </label>

                  <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                    <NumberField
                      label="Max VH Instability"
                      value={params.s2MaxVhInstability}
                      min={0}
                      max={200}
                      step={0.5}
                      nullable
                      overridden={isOverridden('s2MaxVhInstability')}
                      onChange={(v) => onChange({ s2MaxVhInstability: v })}
                      tooltip={{
                        title: 'VH 不稳定性指数上限 (--max_vh_instability)',
                        meaning: '基于 Biopython Guruprasad 算法计算的蛋白质体外不稳定性指数上限。',
                        method: '超过此值的 VH 变体将在 Stage 2 被直接过滤。留空表示不限制。',
                        recommended: '经验标准：< 40 表示稳定蛋白。默认留空（先保留结构最优再在看板评估）；若需严格 CMC 筛查，建议填 40 或 45。',
                        formula: '--max_vh_instability <数值>',
                      }}
                    />
                    <NumberField
                      label="Min VH pI"
                      value={params.s2MinVhPi}
                      min={0}
                      max={14}
                      step={0.1}
                      nullable
                      overridden={isOverridden('s2MinVhPi')}
                      onChange={(v) => onChange({ s2MinVhPi: v })}
                      tooltip={{
                        title: 'VH 等电点下限 (--min_vh_pi)',
                        meaning: '设定 VH 链理论等电点（pI）的最低可接受阈值，避免在制剂 pH（通常 5.5–6.5）附近发生沉淀聚集。',
                        recommended: '常规治疗性抗体 VH 建议范围：6.5–9.5；默认留空不限制，严格 CMC 筛查可填 6.5 或 7.0。',
                        formula: '--min_vh_pi <数值>',
                      }}
                    />
                    <NumberField
                      label="Max VH pI"
                      value={params.s2MaxVhPi}
                      min={0}
                      max={14}
                      step={0.1}
                      nullable
                      overridden={isOverridden('s2MaxVhPi')}
                      onChange={(v) => onChange({ s2MaxVhPi: v })}
                      tooltip={{
                        title: 'VH 等电点上限 (--max_vh_pi)',
                        meaning: '设定 VH 链理论等电点（pI）的最高上限，过高正电荷可能导致非特异性结合与体内清除加快（PK 变差）。',
                        recommended: '默认留空不限制；若需控制非特异性电荷风险，建议填 9.0–9.5。',
                        formula: '--max_vh_pi <数值>',
                      }}
                    />
                    {!isVhh && (
                      <>
                        <NumberField
                          label="Max VL Instability"
                          value={params.s2MaxVlInstability}
                          min={0}
                          max={200}
                          step={0.5}
                          nullable
                          overridden={isOverridden('s2MaxVlInstability')}
                          onChange={(v) => onChange({ s2MaxVlInstability: v })}
                          tooltip={{
                            title: 'VL 不稳定性指数上限 (--max_vl_instability)',
                            meaning: '控制轻链 VL 的 Biopython 不稳定性指数上限，低于 40 通常代表体外热稳定性良好。',
                            recommended: '默认留空不限制；严格 CMC 控制建议填 40 或 45。',
                            formula: '--max_vl_instability <数值>',
                          }}
                        />
                        <NumberField
                          label="Min VL pI"
                          value={params.s2MinVlPi}
                          min={0}
                          max={14}
                          step={0.1}
                          nullable
                          overridden={isOverridden('s2MinVlPi')}
                          onChange={(v) => onChange({ s2MinVlPi: v })}
                          tooltip={{
                            title: 'VL 等电点下限 (--min_vl_pi)',
                            meaning: '设定轻链 VL 理论等电点（pI）下限，规避等电点落入制剂缓冲液 pH 区间。',
                            recommended: '默认留空不限制；常规可设 6.0–6.5。',
                            formula: '--min_vl_pi <数值>',
                          }}
                        />
                        <NumberField
                          label="Max VL pI"
                          value={params.s2MaxVlPi}
                          min={0}
                          max={14}
                          step={0.1}
                          nullable
                          overridden={isOverridden('s2MaxVlPi')}
                          onChange={(v) => onChange({ s2MaxVlPi: v })}
                          tooltip={{
                            title: 'VL 等电点上限 (--max_vl_pi)',
                            meaning: '设定轻链 VL 理论等电点（pI）上限，控制过强正电带来的黏度与非特异性风险。',
                            recommended: '默认留空不限制；常规可设 9.0–9.5。',
                            formula: '--max_vl_pi <数值>',
                          }}
                        />
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Stage 3 */}
      <div className="border-b border-slate-200 pb-4">
        <button
          type="button"
          onClick={() => toggle('stage3')}
          className="w-full flex items-center justify-between text-left py-1.5 cursor-pointer"
        >
          <span className="text-[14px] font-bold text-slate-950 flex items-center gap-2">
            {openSections.stage3 ? <ChevronDown className="w-4 h-4 text-blue-600" /> : <ChevronRight className="w-4 h-4 text-slate-500" />}
            03. Stage 3 — Elite Selection &amp; High-Precision AF3 Polish
          </span>
          <span className="text-xs font-mono font-medium text-slate-600 tabular-nums">
            MSA={params.s3MsaStrategy} · top_n={params.s3TopN}
          </span>
        </button>

        {openSections.stage3 && (
          <div className="space-y-3 mt-3">
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <span className={`text-xs font-medium ${isOverridden('s3MsaStrategy') ? 'text-blue-700' : 'text-slate-700'}`}>
                  Stage 3 MSA Strategy (S3_MSA_STRATEGY){isOverridden('s3MsaStrategy') ? ' *' : ''}
                </span>
                <InfoTooltip
                  title="Stage 3 AF3 多序列比对策略 (S3_MSA_STRATEGY)"
                  meaning="决定进入 Stage 3 精修的精英分子是重新独立搜索完整 CPU MSA，还是直接复用 Stage 2 劫持的基线 MSA。"
                  method="• fresh：为每个精英分子单独提交真实的 CPU MSA 搜索，再进入 AF3 GPU 精修，构象还原精度最高，但 CPU 排队耗时较长。\n• shared：通过硬链接复用基线 MSA，跳过 CPU 搜索直接进 GPU 折叠，速度提升数倍至十倍。"
                  recommended="• 最终临床申报 / 重点靶点（top_n ≤ 500）：推荐 fresh（最高精度）。\n• 大批量高通量筛选 / top_n = 1000 或集群 CPU 队列拥堵时：推荐 shared（速度极快，框架突变差异微小时精度几乎一致）。"
                  formula='S3_MSA_STRATEGY="fresh" | "shared"'
                />
              </div>
              <div className="inline-flex p-0.5 bg-slate-100 rounded-lg border border-slate-200">
                {(['fresh', 'shared'] as S3MsaStrategy[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => onChange({ s3MsaStrategy: mode })}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      params.s3MsaStrategy === mode
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {mode === 'fresh' ? 'fresh · Independent CPU MSA (Accurate)' : 'shared · Reuse S2 MSA (Fast)'}
                  </button>
                ))}
              </div>
            </div>

            <div className={`grid ${compact ? 'grid-cols-2' : 'grid-cols-2 md:grid-cols-4'} gap-3.5`}>
              <div className="space-y-1">
                <NumberField
                  label="Elite Quota (--top_n)"
                  value={params.s3TopN}
                  min={5}
                  max={50000}
                  step={50}
                  overridden={isOverridden('s3TopN')}
                  onChange={(v) => v !== null && onChange({ s3TopN: v })}
                  tooltip={{
                    title: 'Stage 3 精英分子配额 (--top_n)',
                    meaning: '从重组候选池中挑出多少个精英分子进入高精度 AF3 折叠与全套成药性/免疫原性评估。',
                    method: '直接线性决定 Stage 3 GPU 算力消耗和 Stage 4 NetMHCIIpan 运行时间。',
                    recommended: '• 快速验证 / 紧急交付：300。\n• 常规推荐平衡档：500。\n• 深度全覆盖（默认）：1000（配合 shared MSA 效率极高）。',
                    formula: '--top_n 1000',
                  }}
                />
                <div className="flex items-center gap-1.5 pt-0.5">
                  {[300, 500, 1000].map((presetVal) => (
                    <button
                      key={presetVal}
                      type="button"
                      onClick={() => onChange({ s3TopN: presetVal })}
                      className={`text-[11px] font-mono px-1.5 py-0.5 rounded border cursor-pointer ${
                        params.s3TopN === presetVal
                          ? 'border-blue-600 text-blue-700 bg-blue-50'
                          : 'border-slate-200 text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      {presetVal}
                    </button>
                  ))}
                </div>
              </div>
              <NumberField
                label="Sweet-Spot Center K"
                value={params.s3SweetSpotK}
                min={-1}
                max={30}
                overridden={isOverridden('s3SweetSpotK')}
                onChange={(v) => v !== null && onChange({ s3SweetSpotK: v })}
                tooltip={{
                  title: 'Stage 3 精英抽样中心 K (--sweet_spot_k)',
                  meaning: '在各突变深度 K 之间分配精英配额的高斯中心点。',
                  method: '设为 -1 时自动沿用帕累托曲线拐点；手动填写具体数字可强制向该突变数集中抽样。',
                  recommended: '建议值：-1（自动，最省心）；若已知目标突变数为 K=5，可手动指定 5。',
                  formula: '--sweet_spot_k -1',
                }}
              />
              <NumberField
                label="Gaussian Sigma (σ)"
                value={params.s3GaussianSigma}
                min={0.1}
                max={20}
                step={0.1}
                overridden={isOverridden('s3GaussianSigma')}
                onChange={(v) => v !== null && onChange({ s3GaussianSigma: v })}
                tooltip={{
                  title: 'Stage 3 抽样高斯宽度 (--gaussian_sigma)',
                  meaning: '控制按 K 桶抽取精英分子的离散程度。',
                  recommended: '建议值：2.0（默认）；数值越小越聚焦中心 K，越大越均匀覆盖高/低突变数。',
                  formula: '--gaussian_sigma 2.0',
                }}
              />
              <NumberField
                label="AF3 Grayscale Cutoff"
                value={params.s3MinAf3Score}
                min={0}
                max={1}
                step={0.05}
                overridden={isOverridden('s3MinAf3Score')}
                onChange={(v) => v !== null && onChange({ s3MinAf3Score: v })}
                tooltip={{
                  title: 'Stage 3 最低 AF3 结构分 (--min_af3_score)',
                  meaning: '从 Stage 2 晋级至 Stage 3 精英池的结构置信度准入门槛。',
                  recommended: '建议值：0.1（默认，保证不误杀潜在优解）；若想严格过滤低分构象可调至 0.3。',
                  formula: '--min_af3_score 0.1',
                }}
              />
            </div>
          </div>
        )}
      </div>

      {/* Stage 4 */}
      <div className="border-b border-slate-200 pb-4">
        <button
          type="button"
          onClick={() => toggle('stage4')}
          className="w-full flex items-center justify-between text-left py-1.5 cursor-pointer"
        >
          <span className="text-[14px] font-bold text-slate-950 flex items-center gap-2">
            {openSections.stage4 ? <ChevronDown className="w-4 h-4 text-blue-600" /> : <ChevronRight className="w-4 h-4 text-slate-500" />}
            04. Stage 4 — Clinical Immunogenicity &amp; Humanness (ProGen2 / NetMHCIIpan / OASIS)
          </span>
          <span className="text-xs font-mono font-medium text-slate-600 tabular-nums">
            {params.s4ProgenDevice} · ADA workers={params.s4AdaWorkers}
          </span>
        </button>

        {openSections.stage4 && (
          <div className={`grid ${compact ? 'grid-cols-1' : 'grid-cols-1 md:grid-cols-3'} gap-3.5 mt-3`}>
            <label className="block space-y-1">
              <div className="flex items-center justify-between gap-1.5">
                <span className={`text-xs font-medium ${isOverridden('s4ProgenModel') ? 'text-blue-700' : 'text-slate-700'}`}>
                  ProGen2 Checkpoint Path
                </span>
                <InfoTooltip
                  title="ProGen2 蛋白语言模型权重 (--model)"
                  meaning="远程服务器上本地部署的 ProGen2 模型目录路径，用于计算序列困惑度（Perplexity，越低越接近天然抗体分布）。"
                  recommended="默认保持集群预置路径（progen2-medium 兼具显存友好度与高精度）；无需改动除非更换模型版本。"
                  formula="--model /share/.../progen2-medium"
                />
              </div>
              <input
                type="text"
                value={params.s4ProgenModel}
                onChange={(e) => onChange({ s4ProgenModel: e.target.value })}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              />
            </label>
            <label className="block space-y-1">
              <div className="flex items-center justify-between gap-1.5">
                <span className={`text-xs font-medium ${isOverridden('s4ProgenDevice') ? 'text-blue-700' : 'text-slate-700'}`}>
                  ProGen2 Device
                </span>
                <InfoTooltip
                  title="ProGen2 推理设备 (--device)"
                  meaning="指定运行 ProGen2 困惑度打分时使用的 GPU 卡号或 CPU 回退模式。"
                  recommended="有 GPU 节点时推荐 cuda:0（1000 条序列仅需数十秒）；若登录节点无 GPU，请切换为 cpu。"
                  formula="--device cuda:0 | cuda:1 | cpu"
                />
              </div>
              <select
                value={params.s4ProgenDevice}
                onChange={(e) => onChange({ s4ProgenDevice: e.target.value })}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-600"
              >
                <option value="cuda:0">cuda:0</option>
                <option value="cuda:1">cuda:1</option>
                <option value="cpu">cpu</option>
              </select>
            </label>
            <NumberField
              label="NetMHCIIpan Workers"
              value={params.s4AdaWorkers}
              min={1}
              max={64}
              overridden={isOverridden('s4AdaWorkers')}
              onChange={(v) => v !== null && onChange({ s4AdaWorkers: v })}
              tooltip={{
                title: 'NetMHCIIpan 并发进程数 (--workers)',
                meaning: '评估 MHC-II HLA-DRB1 表位结合与预测临床 ADA 风险时的并发进程数。',
                method: '每个 worker 会频繁读写临时文件，过高并发可能导致 NFS 共享磁盘 I/O 阻塞。',
                recommended: '建议值：12–20（默认 15，兼顾吞吐量与磁盘稳定性）；若遇 I/O 报错请降为 8–10。',
                formula: '--workers 15',
              }}
            />
          </div>
        )}
      </div>

      {/* Stage 5 */}
      <div>
        <button
          type="button"
          onClick={() => toggle('stage5')}
          className="w-full flex items-center justify-between text-left py-1.5 cursor-pointer"
        >
          <span className="text-[14px] font-bold text-slate-950 flex items-center gap-2">
            {openSections.stage5 ? <ChevronDown className="w-4 h-4 text-blue-600" /> : <ChevronRight className="w-4 h-4 text-slate-500" />}
            05. Stage 5 — Finalist Selection &amp; Word Deliverable
          </span>
          <span className="text-xs font-mono font-medium text-slate-600 tabular-nums">
            top_k={params.s5TopK} · σ={params.s5GaussianSigma}
          </span>
        </button>

        {openSections.stage5 && (
          <div className={`grid ${compact ? 'grid-cols-2' : 'grid-cols-1 md:grid-cols-3'} gap-3.5 mt-3`}>
            <div className="space-y-1">
              <NumberField
                label="Finalist Quota (--top_k)"
                value={params.s5TopK}
                min={1}
                max={10000}
                overridden={isOverridden('s5TopK')}
                onChange={(v) => v !== null && onChange({ s5TopK: v })}
                tooltip={{
                  title: '终选湿实验名单数量 (--top_k)',
                  meaning: '最终选入终选汇总表、基因合成 FASTA 以及 Word 结题报告的优胜变体数量。',
                  method: '支持后续在 Analytics 看板中对终选名单二次勾选删减，并一键重新生成精简版 Word 报告。',
                  recommended: '• 直接湿实验表达：20–30。\n• 预留人工复核删减空间（推荐）：50–100。\n• 保留全量用于深度分析：1000。',
                  formula: '--top_k 20 | 50 | 100 | 1000',
                }}
              />
              <div className="flex items-center gap-1.5 pt-0.5">
                {[20, 50, 100, 1000].map((presetVal) => (
                  <button
                    key={presetVal}
                    type="button"
                    onClick={() => onChange({ s5TopK: presetVal })}
                    className={`text-[11px] font-mono px-1.5 py-0.5 rounded border cursor-pointer ${
                      params.s5TopK === presetVal
                        ? 'border-blue-600 text-blue-700 bg-blue-50'
                        : 'border-slate-200 text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {presetVal}
                  </button>
                ))}
              </div>
            </div>
            <NumberField
              label="Sweet-Spot Center K"
              value={params.s5SweetSpotK}
              min={-1}
              max={30}
              overridden={isOverridden('s5SweetSpotK')}
              onChange={(v) => v !== null && onChange({ s5SweetSpotK: v })}
              tooltip={{
                title: 'Stage 5 终选中心 K (--sweet_spot_k)',
                meaning: '瀑布式多通道终选时的目标突变深度中心。',
                method: '设为 -1 时根据结构、免疫原性与人源化综合帕累托前沿自动确定最佳突变数。',
                recommended: '建议值：-1（自动识别最佳甜蜜点）；如需在 Word 报告中强制突出某一突变数档位，可指定具体整数。',
                formula: '--sweet_spot_k -1',
              }}
            />
            <NumberField
              label="Gaussian Sigma (σ)"
              value={params.s5GaussianSigma}
              min={0.1}
              max={20}
              step={0.1}
              overridden={isOverridden('s5GaussianSigma')}
              onChange={(v) => v !== null && onChange({ s5GaussianSigma: v })}
              tooltip={{
                title: 'Stage 5 终选高斯宽度 (--gaussian_sigma)',
                meaning: '控制最终湿实验推荐名单在各 K 值突变梯度的分布集中度。',
                recommended: '建议值：1.5（默认，相比 Stage 2/3 更收紧，确保最终交付的分子集中在最优性价比突变数区间）。',
                formula: '--gaussian_sigma 1.5',
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
