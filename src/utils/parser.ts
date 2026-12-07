import Papa from 'papaparse';
import {
  AntibodyType,
  CandidateRow,
  ChainMutationSite,
  MandatorySiteEntry,
  ParsedChain,
  PreflightIssue,
  S1Mode,
  TargetDraft,
  TargetPipelineParams,
} from '../types';

/**
 * Parses a 5-line antibody alignment file matching 01_generate_combinations.py logic.
 */
export function parseAlignmentFile(fileName: string, rawContent: string): {
  prefix: string;
  antibodyType: AntibodyType;
  baseName: string;
  slurmTargetId: string;
  vh: ParsedChain | null;
  vl: ParsedChain | null;
  parseError?: string;
} {
  const cleanFileName = fileName.split(/[/\\]/).pop() || fileName;
  const prefix = cleanFileName.replace(/\.txt$/i, '');
  const lines = rawContent.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');

  const blocks: ParsedChain[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) {
      i += 1;
      continue;
    }
    if ((line.includes(' VH') || line.includes(' VL')) && i + 4 < lines.length) {
      const headerName = line;
      const origSeq = lines[i + 1].trim();
      const diffLine = lines[i + 2];
      const humSeq = lines[i + 3].trim();
      const featLine = lines[i + 4];
      const basePart = headerName.split(/ VH| VL/)[0].trim();
      const chainType: 'VH' | 'VL' = headerName.includes(' VH') ? 'VH' : 'VL';

      blocks.push(buildParsedChain(headerName, basePart, chainType, origSeq, diffLine, humSeq, featLine));
      i += 5;
      continue;
    }
    i += 1;
  }

  const vh = blocks.find((b) => b.chainType === 'VH') || null;
  const vl = blocks.find((b) => b.chainType === 'VL') || null;
  const antibodyType: AntibodyType = vl ? 'VHVL' : 'VHH';
  const baseName = (vh?.baseName || vl?.baseName || prefix).split(' ')[0];

  // Mirror run_ultimate_pipeline_full_*.sh line 166:
  // sample_json = 000000001_${baseName}_Parental_Murine.json
  // target_id = awk -F'_' '{print $2"_"$3}'
  const sampleStem = `000000001_${baseName}_Parental_Murine`;
  const stemParts = sampleStem.split('_');
  const slurmTargetId = `${stemParts[1] || ''}_${stemParts[2] || ''}`;

  const parseError = !vh ? '未识别到有效的 5 行 VH 比对块（首行需包含 " VH"）' : undefined;

  return {
    prefix,
    antibodyType,
    baseName,
    slurmTargetId,
    vh,
    vl,
    parseError,
  };
}

function buildParsedChain(
  headerName: string,
  baseName: string,
  chainType: 'VH' | 'VL',
  origSeq: string,
  diffLine: string,
  humSeq: string,
  featLine: string
): ParsedChain {
  const seqLen = humSeq.length;
  const cdrRegions: Array<{ start: number; end: number; name: string }> = [];
  const cdrRegex = /\^+/g;
  let match: RegExpExecArray | null;
  let cdrIdx = 1;
  while ((match = cdrRegex.exec(featLine)) !== null) {
    cdrRegions.push({
      start: match.index + 1,
      end: match.index + match[0].length,
      name: `CDR${cdrIdx}`,
    });
    cdrIdx += 1;
  }

  const vernierIndices = new Set<number>();
  for (let idx = 0; idx < featLine.length; idx += 1) {
    if (featLine[idx] === '°') {
      vernierIndices.add(idx);
    }
  }

  const cdrAdj = new Set<number>();
  for (const r of cdrRegions) {
    const start0 = r.start - 1;
    const end0 = r.end; // exclusive
    for (let k = 1; k <= 3; k += 1) {
      if (start0 - k >= 0) cdrAdj.add(start0 - k);
      if (end0 + k - 1 < seqLen) cdrAdj.add(end0 + k - 1);
    }
  }

  const vernierAdj = new Set<number>();
  for (const vIdx of vernierIndices) {
    for (let k = 1; k <= 3; k += 1) {
      if (vIdx - k >= 0) vernierAdj.add(vIdx - k);
      if (vIdx + k < seqLen) vernierAdj.add(vIdx + k);
    }
  }

  const cdrPosSet = new Set<number>();
  for (const r of cdrRegions) {
    for (let p = r.start - 1; p < r.end; p += 1) {
      cdrPosSet.add(p);
    }
  }

  const mutationsAll: ChainMutationSite[] = [];
  for (let idx = 0; idx < seqLen; idx += 1) {
    const diff = idx < diffLine.length ? diffLine[idx] : ' ';
    if ((diff === '+' || diff === '.') && idx < origSeq.length && humSeq[idx] !== origSeq[idx]) {
      const isVernier = vernierIndices.has(idx);
      const isCdr = cdrPosSet.has(idx);
      const isCdrAdj = cdrAdj.has(idx);
      const isVernierAdj = vernierAdj.has(idx);
      const isKeyArea = isVernier || isCdrAdj || isVernierAdj;
      mutationsAll.push({
        pos: idx + 1,
        humAA: humSeq[idx],
        origAA: origSeq[idx],
        label: `${humSeq[idx]}${idx + 1}${origSeq[idx]}`,
        diffChar: diff,
        isVernier,
        isCdr,
        isCdrAdj,
        isVernierAdj,
        isKeyArea,
      });
    }
  }

  return {
    headerName,
    baseName,
    chainType,
    origSeq,
    diffLine,
    humSeq,
    featLine,
    cdrRegions,
    vernierPositions: Array.from(vernierIndices).map((x) => x + 1).sort((a, b) => a - b),
    mutationsAll,
  };
}

export function getModeFilteredMutations(chain: ParsedChain | null, mode: S1Mode): ChainMutationSite[] {
  if (!chain) return [];
  if (mode === 'all') return chain.mutationsAll;
  if (mode === 'both') return chain.mutationsAll.filter((m) => m.isKeyArea);
  if (mode === 'dot') return chain.mutationsAll.filter((m) => m.isKeyArea && m.diffChar === '.');
  if (mode === 'plus') return chain.mutationsAll.filter((m) => m.isKeyArea && m.diffChar === '+');
  return chain.mutationsAll;
}

/**
 * Parses a Mutation/*_mutation_sites.txt file (e.g. VHH:F27E, VH:R72V, VL:Y36F).
 */
export function parseMutationSitesFile(rawContent: string): MandatorySiteEntry[] {
  const entries: MandatorySiteEntry[] = [];
  const seen = new Set<string>();
  const lines = rawContent.replace(/\r\n/g, '\n').split('\n');
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const upper = trimmed.toUpperCase();
    let chain: 'VH' | 'VL' | 'VHH' | null = null;
    let label = '';
    if (upper.startsWith('VHH:')) {
      chain = 'VHH';
      label = upper.slice(4).trim();
    } else if (upper.startsWith('VH:')) {
      chain = 'VH';
      label = upper.slice(3).trim();
    } else if (upper.startsWith('VL:')) {
      chain = 'VL';
      label = upper.slice(3).trim();
    }
    if (chain && label) {
      const dedupKey = `${chain === 'VHH' ? 'VH' : chain}:${label}`;
      if (!seen.has(dedupKey)) {
        seen.add(dedupKey);
        entries.push({ chain, label, rawLine: `${chain}:${label}` });
      }
    }
  }
  return entries;
}

export function serializeMutationSites(entries: MandatorySiteEntry[]): string {
  return entries.map((e) => `${e.chain}:${e.label}`).join('\n') + (entries.length > 0 ? '\n' : '');
}

/**
 * Detects whether an uploaded txt file is a Mutation sites file vs an alignment Targets file.
 */
export function classifyUploadedTxt(fileName: string, content: string): 'target' | 'mutation' | 'unknown' {
  const lowerName = fileName.toLowerCase();
  if (lowerName.endsWith('_mutation_sites.txt') || lowerName.includes('/mutation/')) {
    return 'mutation';
  }
  const lines = content
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'));

  if (lines.length === 0) return 'unknown';

  const hasAlignmentHeader = lines.some((l) => /\s(VHH|VH|VL)(\s|$)/.test(l));
  if (hasAlignmentHeader) return 'target';

  const allMutationLines = lines.every((l) => /^(VHH|VH|VL):[A-Z\-]\d+[A-Z\-]$/i.test(l));
  if (allMutationLines) return 'mutation';

  return 'unknown';
}

function nChooseK(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k === 0 || k === n) return 1;
  let res = 1;
  const effK = Math.min(k, n - k);
  for (let i = 1; i <= effK; i += 1) {
    res = Math.round((res * (n - effK + i)) / i);
    if (res > 1_000_000) return 1_000_000;
  }
  return res;
}

/**
 * Estimates total AF3 JSON count generated by Stage 1 (01_generate_combinations.py).
 */
export function estimateStage1Count(target: TargetDraft, params: TargetPipelineParams): number {
  const vhMuts = getModeFilteredMutations(target.vh, params.s1Mode).length;
  const vlMuts = getModeFilteredMutations(target.vl, params.s1Mode).length;
  const totalMuts = vhMuts + vlMuts;
  const baselines = 2; // Parental_Murine + Humanized_Original

  if (params.s1RunType === 'k_point_explore') {
    let variants = 0;
    for (let k = 1; k <= Math.min(params.s1MaxK, totalMuts); k += 1) {
      variants += nChooseK(totalMuts, k);
    }
    return baselines + variants;
  }
  if (params.s1RunType === 'single') {
    return baselines + Math.min(vhMuts, params.s1Limit) + Math.min(vlMuts, params.s1Limit);
  }
  // combination or single_combination
  const vhCombos = Math.min(Math.pow(2, Math.min(vhMuts, 16)), params.s1Limit);
  const vlCombos = target.vl ? Math.min(Math.pow(2, Math.min(vlMuts, 16)), params.s1Limit) : 1;
  return baselines + Math.max(0, vhCombos * vlCombos - 1);
}

/**
 * 6-point Preflight Validation for each target before HPC submission.
 */
export function validateTarget(
  target: TargetDraft,
  params: TargetPipelineParams,
  allTargets: TargetDraft[]
): PreflightIssue[] {
  const issues: PreflightIssue[] = [];

  // 1. Safe filename & prefix check
  if (!/^[A-Za-z0-9._-]+$/.test(target.prefix) || target.prefix.includes('..')) {
    issues.push({
      severity: 'error',
      code: 'INVALID_PREFIX',
      message: `Target prefix "${target.prefix}" contains invalid characters (allowed: letters, digits, _, ., -).`,
    });
  }

  // 2. 5-line alignment format check
  if (!target.vh) {
    issues.push({
      severity: 'error',
      code: 'MISSING_VH',
      message: 'No valid 5-line VH alignment block found (header line must include " VH").',
    });
    return issues;
  }

  const checkChainIntegrity = (chain: ParsedChain) => {
    if (chain.origSeq.length !== chain.humSeq.length) {
      issues.push({
        severity: 'error',
        code: `${chain.chainType}_LEN_MISMATCH`,
        message: `${chain.chainType} parental length (${chain.origSeq.length}) differs from humanized length (${chain.humSeq.length}); 08b MSA hijack and residue indexing will fail.`,
      });
    }
    if (chain.cdrRegions.length === 0) {
      issues.push({
        severity: 'warning',
        code: `${chain.chainType}_NO_CDR`,
        message: `No CDR (^) markers detected on ${chain.chainType} Line 5 feature track.`,
      });
    }
  };

  checkChainIntegrity(target.vh);
  if (target.vl) checkChainIntegrity(target.vl);

  const vhPool = getModeFilteredMutations(target.vh, params.s1Mode);
  const vlPool = getModeFilteredMutations(target.vl, params.s1Mode);
  if (vhPool.length + vlPool.length === 0) {
    issues.push({
      severity: 'error',
      code: 'NO_MUTABLE_SITES',
      message: `Zero mutable difference sites (+/.) extracted under Stage 1 mode (${params.s1Mode}).`,
    });
  }

  // 3. Duplicate Prefix or Slurm Radar target_id collision check
  const activeTargets = allTargets.filter((t) => t.enabled);
  const dupPrefix = activeTargets.filter((t) => t.prefix === target.prefix);
  if (dupPrefix.length > 1) {
    issues.push({
      severity: 'error',
      code: 'DUPLICATE_PREFIX',
      message: `Duplicate target filename "${target.prefix}.txt" in batch — sandbox directories would collide.`,
    });
  }

  const dupSlurm = activeTargets.filter((t) => t.id !== target.id && t.slurmTargetId === target.slurmTargetId);
  if (dupSlurm.length > 0) {
    issues.push({
      severity: 'warning',
      code: 'SLURM_RADAR_COLLISION',
      message: `Derived Slurm radar token [${target.slurmTargetId}] matches ${dupSlurm.map((d) => d.prefix).join(', ')} (safe in sequential mode, but unique header IDs are recommended).`,
    });
  }

  // 4. Mandatory mutation sites integrity check
  const vhReqCount = target.mandatorySites.filter((s) => s.chain === 'VH' || s.chain === 'VHH').length;
  const vlReqCount = target.mandatorySites.filter((s) => s.chain === 'VL').length;
  const totalReq = vhReqCount + vlReqCount;

  const vhPoolLabels = new Set(vhPool.map((m) => m.label.toUpperCase()));
  const vlPoolLabels = new Set(vlPool.map((m) => m.label.toUpperCase()));

  for (const entry of target.mandatorySites) {
    const isVl = entry.chain === 'VL';
    const chain = isVl ? target.vl : target.vh;
    if (!chain) {
      issues.push({
        severity: 'error',
        code: 'MANDATORY_CHAIN_MISSING',
        message: `Mandatory site ${entry.rawLine} references a chain absent in this ${target.antibodyType} target.`,
      });
      continue;
    }

    const m = entry.label.match(/^([A-Z\-])(\d+)([A-Z\-])$/);
    if (!m) {
      issues.push({
        severity: 'error',
        code: 'MANDATORY_BAD_SYNTAX',
        message: `Invalid mandatory site syntax "${entry.rawLine}" — expected <HumAA><Pos><OrigAA> (e.g., F27E).`,
      });
      continue;
    }

    const [, humAA, posStr, origAA] = m;
    const pos = parseInt(posStr, 10);
    if (pos < 1 || pos > chain.humSeq.length) {
      issues.push({
        severity: 'error',
        code: 'MANDATORY_OUT_OF_RANGE',
        message: `Mandatory site ${entry.rawLine} position ${pos} exceeds ${chain.chainType} length (${chain.humSeq.length}).`,
      });
      continue;
    }

    const actualHum = chain.humSeq[pos - 1];
    const actualOrig = chain.origSeq[pos - 1];
    if (actualHum !== humAA || actualOrig !== origAA) {
      issues.push({
        severity: 'error',
        code: 'MANDATORY_RESIDUE_MISMATCH',
        message: `Mandatory site ${entry.rawLine} mismatches sequence at ${chain.chainType} #${pos}: expected ${actualHum}${pos}${actualOrig}.`,
      });
      continue;
    }

    const poolSet = isVl ? vlPoolLabels : vhPoolLabels;
    if (!poolSet.has(entry.label.toUpperCase())) {
      issues.push({
        severity: 'error',
        code: 'MANDATORY_NOT_IN_POOL',
        message: `Mandatory site ${entry.rawLine} is excluded by Stage 1 mode (${params.s1Mode}), which causes Stage 2 recombination to yield 0 combinations.`,
      });
    }
  }

  // 5. Parameter constraint checks
  if (params.s2MinMuts > params.s2MaxMuts) {
    issues.push({
      severity: 'error',
      code: 'MIN_GT_MAX_MUTS',
      message: `Stage 2 min_muts (${params.s2MinMuts}) exceeds max_muts (${params.s2MaxMuts}).`,
      autoFix: {
        label: `Set max_muts = ${params.s2MinMuts}`,
        patch: { s2MaxMuts: params.s2MinMuts },
      },
    });
  }

  if (vhReqCount > params.s2MaxVh) {
    issues.push({
      severity: 'error',
      code: 'VH_REQ_EXCEEDS_MAX',
      message: `Mandatory VH sites (${vhReqCount}) exceed Stage 2 --max_vh (${params.s2MaxVh}), which skips all combinations in script 06.`,
      autoFix: {
        label: `Raise max_vh to ${vhReqCount + 2}`,
        patch: { s2MaxVh: vhReqCount + 2 },
      },
    });
  }

  if (vlReqCount > params.s2MaxVl) {
    issues.push({
      severity: 'error',
      code: 'VL_REQ_EXCEEDS_MAX',
      message: `Mandatory VL sites (${vlReqCount}) exceed Stage 2 --max_vl (${params.s2MaxVl}).`,
      autoFix: {
        label: `Raise max_vl to ${vlReqCount + 2}`,
        patch: { s2MaxVl: vlReqCount + 2 },
      },
    });
  }

  if (totalReq > params.s2MaxMuts) {
    issues.push({
      severity: 'error',
      code: 'TOTAL_REQ_EXCEEDS_MAX',
      message: `Total mandatory sites (${totalReq}) exceed Stage 2 --max_muts (${params.s2MaxMuts}).`,
      autoFix: {
        label: `Raise max_muts to ${totalReq + 3}`,
        patch: { s2MaxMuts: totalReq + 3 },
      },
    });
  }

  if (totalReq > params.s2MinMuts && totalReq <= params.s2MaxMuts) {
    issues.push({
      severity: 'warning',
      code: 'MIN_MUTS_BELOW_MANDATORY',
      message: `${totalReq} mandatory sites locked while --min_muts=${params.s2MinMuts} (buckets K < ${totalReq} will be skipped).`,
      autoFix: {
        label: `Set min_muts = ${totalReq}`,
        patch: { s2MinMuts: totalReq },
      },
    });
  }

  // 6. Stage 1 & Stage 5 workload warnings
  const estS1 = estimateStage1Count(target, params);
  if (estS1 > 400) {
    issues.push({
      severity: 'warning',
      code: 'LARGE_S1_POOL',
      message: `Stage 1 will generate ~${estS1.toLocaleString()} AF3 JSON inputs — verify max_k (${params.s1MaxK}) and GPU quota.`,
    });
  }

  if (params.s5TopK > 200) {
    issues.push({
      severity: 'warning',
      code: 'LARGE_WORD_REPORT',
      message: `Stage 5 top_k=${params.s5TopK} produces a large Word deliverable (wet-lab batches typically use 20–50, or trim later in Analytics).`,
    });
  }

  return issues;
}

/**
 * Parses stage1_antibody_analysis_report_final.txt for CDR1/2/3 residue index ranges,
 * mirroring 18_generate_word_report.py's parse_report_for_indices().
 */
export function parseReportCdrIndices(
  reportTxt: string
): {
  vh: Array<{ name: string; start: number; end: number }>;
  vl: Array<{ name: string; start: number; end: number }>;
} {
  const result = {
    vh: [] as Array<{ name: string; start: number; end: number }>,
    vl: [] as Array<{ name: string; start: number; end: number }>,
  };
  if (!reportTxt || !reportTxt.trim()) return result;

  const blocks = reportTxt.split('抗体名称: ').slice(1);
  for (const block of blocks) {
    const lines = block.trim().split(/\r?\n/);
    if (lines.length === 0) continue;
    const header = lines[0].trim();
    const isVl = /\bVL\b/i.test(header) || header.includes(' VL');
    const isVh = /\bVH\b/i.test(header) || header.includes(' VH');
    const targetList = isVl ? result.vl : isVh ? result.vh : result.vh;

    if (targetList.length > 0) continue;

    for (const line of lines) {
      const m = line.match(/(CDR[123])\s*氨基酸:/);
      if (m) {
        const nums: number[] = [];
        const re = /[A-Z](\d+)[A-Z]/g;
        let hit: RegExpExecArray | null;
        while ((hit = re.exec(line)) !== null) {
          nums.push(parseInt(hit[1], 10));
        }
        if (nums.length > 0) {
          targetList.push({
            name: m[1],
            start: Math.min(...nums),
            end: Math.max(...nums),
          });
        }
      }
    }
  }
  return result;
}

/**
 * Normalizes _dashboard.csv or _top_dreamteam_report.csv into strongly typed CandidateRow[]
 * while preserving exact original column headers for lossless round-trip curation.
 */
export function parseResultsCsvWithMeta(csvText: string): {
  headers: string[];
  rows: CandidateRow[];
} {
  const parsed = Papa.parse<Record<string, string>>(csvText.replace(/^\uFEFF/, ''), {
    header: true,
    skipEmptyLines: true,
  });

  const headers = (parsed.meta.fields || []).filter((f) => f !== undefined && f !== null && f !== '');

  const toNum = (val: string | undefined): number | null => {
    if (val === undefined || val === null) return null;
    const cleaned = String(val).replace('%', '').trim();
    if (!cleaned || cleaned === 'NA' || cleaned === 'nan' || cleaned === 'Error') return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  };

  const toPct = (val: string | undefined): number | null => {
    const n = toNum(val);
    if (n === null) return null;
    return n <= 1.05 ? Number((n * 100).toFixed(2)) : Number(n.toFixed(2));
  };

  const rows: CandidateRow[] = (parsed.data || [])
    .filter((row) => row.Name && String(row.Name).trim() !== '')
    .map((row) => {
      const rawNo = String(row.No || '').replace(/^="/, '').replace(/"$/, '').trim();
      const digits = rawNo.match(/\d+/);
      const cleanNo = digits ? digits[0].padStart(9, '0') : rawNo;
      const name = String(row.Name || '').trim();
      const bucketLower = String(row.Bucket || '').trim().toLowerCase();
      const mutCountVal = toNum(row.Mut_Count);
      const isParental =
        cleanNo === '000000001' ||
        name.endsWith('_Parental_Murine') ||
        name === 'Parental_Murine';
      const isHumBase =
        !isParental &&
        (cleanNo === '000000002' ||
          name.endsWith('_VH_Humanized_Original_VL_Humanized_Original') ||
          name === 'Humanized_Original' ||
          (bucketLower === 'baseline' &&
            (mutCountVal === null || mutCountVal === 0) &&
            name.endsWith('Humanized_Original')));

      return {
        Mut_No: row.Mut_No,
        No: rawNo,
        CleanNo: cleanNo,
        Name: name,
        Bucket: row.Bucket,
        Cluster_ID: row.Cluster_ID,
        Selection_Channel: row.Selection_Channel,
        Selected_Strategy: row.Selected_Strategy,
        Mut_Count: mutCountVal !== null ? mutCountVal : 0,

        VH_Length: toNum(row.VH_Length),
        VH_MW: toNum(row.VH_MW),
        VH_pI: toNum(row.VH_pI),
        VH_GRAVY: toNum(row.VH_GRAVY),
        VH_Instability: toNum(row.VH_Instability),
        VH_Charge_pH7_4: toNum(row['VH_Charge_pH7.4']),
        VH_Glyco_Count: toNum(row.VH_Glyco_Count),
        VH_Glyco_Sites: String(row.VH_Glyco_Sites || '').trim(),

        VL_Length: toNum(row.VL_Length),
        VL_MW: toNum(row.VL_MW),
        VL_pI: toNum(row.VL_pI),
        VL_GRAVY: toNum(row.VL_GRAVY),
        VL_Instability: toNum(row.VL_Instability),
        VL_Charge_pH7_4: toNum(row['VL_Charge_pH7.4']),
        VL_Glyco_Count: toNum(row.VL_Glyco_Count),
        VL_Glyco_Sites: String(row.VL_Glyco_Sites || '').trim(),

        // Strict Stage 3 Authoritative AlphaFold3 structural metrics (AF3_* columns only — never Stage 2 bare fallbacks)
        AF3_DockQ: toNum(row.AF3_DockQ),
        AF3_total_CDR_RMSD: toNum(row.AF3_total_CDR_RMSD),
        AF3_total_CDR_CA_RMSD: toNum(row.AF3_total_CDR_CA_RMSD),
        AF3_pLDDT: toNum(row.AF3_pLDDT),
        AF3_pTM: toNum(row.AF3_pTM),
        AF3_ipTM: toNum(row.AF3_ipTM),
        AF3_iRMSD: toNum(row.AF3_iRMSD),
        AF3_LRMSD: toNum(row.AF3_LRMSD),
        AF3_fnat: toNum(row.AF3_fnat),

        ProGen2_VH_PPL: toNum(row.ProGen2_VH_PPL),
        ProGen2_VL_PPL: toNum(row.ProGen2_VL_PPL),
        ProGen2_Perplexity: toNum(row.ProGen2_Perplexity),

        VH_DRB1_Score: toNum(row.VH_DRB1_Score),
        VL_DRB1_Score: toNum(row.VL_DRB1_Score),
        Global_DRB1_Score: toNum(row.Global_DRB1_Score),
        Predicted_ADA_Rate: toNum(row['Predicted_ADA_Rate(%)']),

        Germline_Content: toPct(row['Germline Content']),
        Heavy_Germline_Content: toPct(row['Heavy Germline Content']),
        Light_Germline_Content: toPct(row['Light Germline Content']),
        Heavy_V_Germline: row['Heavy V Germline'],
        Heavy_J_Germline: row['Heavy J Germline'],
        Light_V_Germline: row['Light V Germline'],
        Light_J_Germline: row['Light J Germline'],

        VH: String(row.VH || '').trim(),
        VL: String(row.VL || '').trim(),
        OASis_Percentile: toPct(row['OASis Percentile']),
        OASis_Identity: toPct(row['OASis Identity']),

        AF3_VH_CDR1_RMSD: toNum(row.AF3_VH_CDR1_RMSD),
        AF3_VH_CDR2_RMSD: toNum(row.AF3_VH_CDR2_RMSD),
        AF3_VH_CDR3_RMSD: toNum(row.AF3_VH_CDR3_RMSD),
        AF3_VL_CDR1_RMSD: toNum(row.AF3_VL_CDR1_RMSD),
        AF3_VL_CDR2_RMSD: toNum(row.AF3_VL_CDR2_RMSD),
        AF3_VL_CDR3_RMSD: toNum(row.AF3_VL_CDR3_RMSD),
        AF3_VH_CDR1_CA_RMSD: toNum(row.AF3_VH_CDR1_CA_RMSD),
        AF3_VH_CDR2_CA_RMSD: toNum(row.AF3_VH_CDR2_CA_RMSD),
        AF3_VH_CDR3_CA_RMSD: toNum(row.AF3_VH_CDR3_CA_RMSD),
        AF3_VL_CDR1_CA_RMSD: toNum(row.AF3_VL_CDR1_CA_RMSD),
        AF3_VL_CDR2_CA_RMSD: toNum(row.AF3_VL_CDR2_CA_RMSD),
        AF3_VL_CDR3_CA_RMSD: toNum(row.AF3_VL_CDR3_CA_RMSD),

        AF3_template: String(row.AF3_template || '').trim() || undefined,
        AF3_predict: String(row.AF3_predict || '').trim() || undefined,

        isBaseline: isParental || isHumBase,
        baselineType: isParental ? 'Parental_Murine' : isHumBase ? 'Humanized_Original' : undefined,
        raw: row,
      };
    });

  return { headers, rows };
}

export function parseResultsCsv(csvText: string): CandidateRow[] {
  return parseResultsCsvWithMeta(csvText).rows;
}

/**
 * Extracts exact back-mutation sites comparing candidate VH/VL sequences against Humanized_Original
 * and attaches the corresponding 0001 Parental residue for 3D atomic sidechain comparison.
 */
export function extractBackMutations(
  row: CandidateRow,
  humanizedBaseline: CandidateRow | null,
  parentalBaseline?: CandidateRow | null
): Array<{
  chain: 'VH' | 'VL';
  pdbChain: 'A' | 'B';
  pos: number;
  humAA: string;
  mutAA: string;
  parentalAA?: string;
  label: string;
  fullLabel: string;
}> {
  if (row.baselineType === 'Humanized_Original') return [];

  const sites: Array<{
    chain: 'VH' | 'VL';
    pdbChain: 'A' | 'B';
    pos: number;
    humAA: string;
    mutAA: string;
    parentalAA?: string;
    label: string;
    fullLabel: string;
  }> = [];

  if (humanizedBaseline && row.baselineType !== 'Parental_Murine') {
    if (row.VH && humanizedBaseline.VH && row.VH.length === humanizedBaseline.VH.length) {
      for (let i = 0; i < row.VH.length; i += 1) {
        if (row.VH[i] !== humanizedBaseline.VH[i]) {
          const label = `${humanizedBaseline.VH[i]}${i + 1}${row.VH[i]}`;
          sites.push({
            chain: 'VH',
            pdbChain: 'A',
            pos: i + 1,
            humAA: humanizedBaseline.VH[i],
            mutAA: row.VH[i],
            parentalAA: parentalBaseline?.VH?.[i] || row.VH[i],
            label,
            fullLabel: `VH:${label}`,
          });
        }
      }
    }
    if (row.VL && humanizedBaseline.VL && row.VL.length === humanizedBaseline.VL.length) {
      for (let i = 0; i < row.VL.length; i += 1) {
        if (row.VL[i] !== humanizedBaseline.VL[i]) {
          const label = `${humanizedBaseline.VL[i]}${i + 1}${row.VL[i]}`;
          sites.push({
            chain: 'VL',
            pdbChain: 'B',
            pos: i + 1,
            humAA: humanizedBaseline.VL[i],
            mutAA: row.VL[i],
            parentalAA: parentalBaseline?.VL?.[i] || row.VL[i],
            label,
            fullLabel: `VL:${label}`,
          });
        }
      }
    }
    if (sites.length > 0) return sites;
  }

  // Fallback: parse from Name (e.g. ..._VH_V2I_L45F_A97L_VL_I2V)
  const vhSection = row.Name.match(/_VH_([^]+?)(?:_VL_|$)/);
  if (vhSection && !vhSection[1].startsWith('Humanized_Original')) {
    const tokens = vhSection[1].split('_');
    for (const tok of tokens) {
      const m = tok.match(/^([A-Z])(\d+)([A-Z])$/);
      if (m) {
        const pos = parseInt(m[2], 10);
        sites.push({
          chain: 'VH',
          pdbChain: 'A',
          pos,
          humAA: m[1],
          mutAA: m[3],
          parentalAA: parentalBaseline?.VH?.[pos - 1] || m[3],
          label: tok,
          fullLabel: `VH:${tok}`,
        });
      }
    }
  }
  const vlSection = row.Name.match(/_VL_([^]+)$/);
  if (vlSection && !vlSection[1].startsWith('Humanized_Original')) {
    const tokens = vlSection[1].split('_');
    for (const tok of tokens) {
      const m = tok.match(/^([A-Z])(\d+)([A-Z])$/);
      if (m) {
        const pos = parseInt(m[2], 10);
        sites.push({
          chain: 'VL',
          pdbChain: 'B',
          pos,
          humAA: m[1],
          mutAA: m[3],
          parentalAA: parentalBaseline?.VL?.[pos - 1] || m[3],
          label: tok,
          fullLabel: `VL:${tok}`,
        });
      }
    }
  }

  return sites;
}

/**
 * Extracts all framework/sequence difference sites between 0001 Parental and 0002 Humanized Original
 * so that 3D inspection of 0001 or 0002 still renders atomic amino acid sidechains.
 */
export function extractParentalDiffSites(
  parentalBaseline: CandidateRow | null,
  humanizedBaseline: CandidateRow | null
): Array<{
  chain: 'VH' | 'VL';
  pdbChain: 'A' | 'B';
  pos: number;
  humAA: string;
  mutAA: string;
  parentalAA: string;
  label: string;
  fullLabel: string;
}> {
  if (!parentalBaseline || !humanizedBaseline) return [];
  const sites: Array<{
    chain: 'VH' | 'VL';
    pdbChain: 'A' | 'B';
    pos: number;
    humAA: string;
    mutAA: string;
    parentalAA: string;
    label: string;
    fullLabel: string;
  }> = [];

  if (parentalBaseline.VH && humanizedBaseline.VH && parentalBaseline.VH.length === humanizedBaseline.VH.length) {
    for (let i = 0; i < parentalBaseline.VH.length; i += 1) {
      if (parentalBaseline.VH[i] !== humanizedBaseline.VH[i]) {
        const label = `${parentalBaseline.VH[i]}${i + 1}${humanizedBaseline.VH[i]}`;
        sites.push({
          chain: 'VH',
          pdbChain: 'A',
          pos: i + 1,
          humAA: humanizedBaseline.VH[i],
          mutAA: humanizedBaseline.VH[i],
          parentalAA: parentalBaseline.VH[i],
          label,
          fullLabel: `VH:${label}`,
        });
      }
    }
  }
  if (parentalBaseline.VL && humanizedBaseline.VL && parentalBaseline.VL.length === humanizedBaseline.VL.length) {
    for (let i = 0; i < parentalBaseline.VL.length; i += 1) {
      if (parentalBaseline.VL[i] !== humanizedBaseline.VL[i]) {
        const label = `${parentalBaseline.VL[i]}${i + 1}${humanizedBaseline.VL[i]}`;
        sites.push({
          chain: 'VL',
          pdbChain: 'B',
          pos: i + 1,
          humAA: humanizedBaseline.VL[i],
          mutAA: humanizedBaseline.VL[i],
          parentalAA: parentalBaseline.VL[i],
          label,
          fullLabel: `VL:${label}`,
        });
      }
    }
  }
  return sites;
}

/**
 * Serializes curated CandidateRow[] back to CSV using exact original column order & raw values
 * so 18_generate_word_report.py can read it cleanly without schema drift.
 */
export function serializeCuratedCsv(headers: string[], rows: CandidateRow[]): string {
  const effectiveHeaders =
    headers.length > 0
      ? headers
      : rows.length > 0
        ? Object.keys(rows[0].raw)
        : [];
  const data = rows.map((r) => {
    const obj: Record<string, string> = {};
    for (const h of effectiveHeaders) {
      obj[h] = r.raw[h] ?? '';
    }
    return obj;
  });
  return '\uFEFF' + Papa.unparse({ fields: effectiveHeaders, data }) + '\n';
}
