export type AntibodyType = 'VHH' | 'VHVL';

export type S1RunType = 'k_point_explore' | 'single' | 'combination' | 'single_combination';
export type S1Mode = 'all' | 'both' | 'dot' | 'plus';
export type S3MsaStrategy = 'fresh' | 'shared';

export interface TargetPipelineParams {
  // Stage 1: 01_generate_combinations.py & 03_analyze_af3_structures.py
  s1RunType: S1RunType;
  s1MaxK: number;
  s1Mode: S1Mode;
  s1Limit: number;
  threads: number;

  // Stage 2: 06_pareto_recombination.py
  s2MaxVh: number;
  s2MaxVl: number;
  s2MinMuts: number;
  s2MaxMuts: number;
  s2MaxClinicalCandidates: number;
  s2SweetSpotK: number;
  s2GaussianSigma: number;
  s2MinAf3Score: number;
  s2McLimit: number;
  s2DisableGlycoFilter: boolean;
  s2MaxVhInstability: number | null;
  s2MaxVlInstability: number | null;
  s2MinVhPi: number | null;
  s2MaxVhPi: number | null;
  s2MinVlPi: number | null;
  s2MaxVlPi: number | null;

  // Stage 3: 08_elite_selector.py & AF3 MSA strategy
  s3MsaStrategy: S3MsaStrategy;
  s3TopN: number;
  s3SweetSpotK: number;
  s3GaussianSigma: number;
  s3MinAf3Score: number;

  // Stage 4: 14_stage4a_progen2.py & 15_stage4b_netmhciipan.py
  s4ProgenModel: string;
  s4ProgenDevice: string;
  s4AdaWorkers: number;

  // Stage 5: 17_final_candidates_selector.py
  s5TopK: number;
  s5SweetSpotK: number;
  s5GaussianSigma: number;

  // Slurm baseline preprocessing
  baselineCpus: number;
}

export interface ToolchainSettings {
  sshHost: string;
  sshPort: string;
  sshUser: string;
  sshPass: string;
  remoteBasePath: string;
  scriptDir: string;
  condaProfile: string;
  envAntibody: string;
  envProgen: string;
  envAda: string;
  envBiophi: string;
  oasisDb: string;
  imgtDbDir: string;
  cpuPartition: string;
  cooldownSeconds: number;
}

export interface ChainMutationSite {
  pos: number; // 1-based residue index
  humAA: string;
  origAA: string;
  label: string; // e.g., F27E (humAA + pos + origAA)
  diffChar: '+' | '.';
  isVernier: boolean;
  isCdr: boolean;
  isCdrAdj: boolean;
  isVernierAdj: boolean;
  isKeyArea: boolean;
}

export interface ParsedChain {
  headerName: string;
  baseName: string;
  chainType: 'VH' | 'VL';
  origSeq: string;
  diffLine: string;
  humSeq: string;
  featLine: string;
  cdrRegions: Array<{ start: number; end: number; name: string }>; // 1-based inclusive
  vernierPositions: number[]; // 1-based
  mutationsAll: ChainMutationSite[];
}

export interface MandatorySiteEntry {
  chain: 'VH' | 'VL' | 'VHH';
  label: string; // e.g. F27E
  rawLine: string;
}

export interface PreflightIssue {
  severity: 'error' | 'warning';
  code: string;
  message: string;
  autoFix?: {
    label: string;
    patch: Partial<TargetPipelineParams>;
  };
}

export interface TargetDraft {
  id: string;
  fileName: string;
  prefix: string; // fileName without .txt
  rawContent: string;
  antibodyType: AntibodyType;
  baseName: string; // e.g. Demo_Nb01 from header line 1
  slurmTargetId: string; // awk -F'_' '{print $2"_"$3}' of 000000001_<baseName>_...
  vh: ParsedChain | null;
  vl: ParsedChain | null;
  mandatoryFileName: string | null;
  mandatorySites: MandatorySiteEntry[];
  selectedSitesContent: string | null; // Optional stage1_selected_sites.txt for single_combination
  paramOverrides: Partial<TargetPipelineParams>;
  enabled: boolean;
}

export interface StageCheckpoint {
  stage: number; // 1..5
  label: string;
  status: 'completed' | 'running' | 'pending' | 'failed';
  detail?: string;
}

export interface TargetJobStatus {
  prefix: string;
  antibodyType: AntibodyType | 'Unknown';
  status: 'Completed' | 'Running' | 'Queued' | 'Failed/Stopped' | 'Pending';
  currentStage: number; // 0..5
  stages: StageCheckpoint[];
  slurmMsaRunning: number;
  slurmMsaPending: number;
  slurmFoldRunning: number;
  slurmFoldPending: number;
  hasWordReport: boolean;
  hasFasta: boolean;
  hasDashboardCsv: boolean;
  hasDreamteamCsv: boolean;
  latestLogFile?: string;
  effectiveParams?: Partial<TargetPipelineParams>;
}

export interface BatchJobStatus {
  batchId: string;
  createdAt: string;
  batchRunning: boolean;
  totalTargets: number;
  completedTargets: number;
  failedTargets: number;
  targets: TargetJobStatus[];
}

export interface BackMutationSite {
  chain: 'VH' | 'VL';
  pdbChain: 'A' | 'B';
  pos: number; // 1-based residue number matching PDB & sequence
  humAA: string;
  mutAA: string;
  parentalAA?: string;
  label: string; // e.g., A97L
  fullLabel: string; // e.g., VH:A97L
}

export interface CandidateRow {
  // Core identification & clustering (Cols 1-8)
  Mut_No?: string;
  No: string;
  CleanNo: string;
  Name: string;
  Bucket?: string;
  Cluster_ID?: string;
  Selection_Channel?: string;
  Selected_Strategy?: string;
  Mut_Count: number;

  // VH Physicochemical (Cols 9-16)
  VH_Length: number | null;
  VH_MW: number | null;
  VH_pI: number | null;
  VH_GRAVY: number | null;
  VH_Instability: number | null;
  VH_Charge_pH7_4: number | null;
  VH_Glyco_Count: number | null;
  VH_Glyco_Sites: string;

  // VL Physicochemical (Cols 17-24)
  VL_Length: number | null;
  VL_MW: number | null;
  VL_pI: number | null;
  VL_GRAVY: number | null;
  VL_Instability: number | null;
  VL_Charge_pH7_4: number | null;
  VL_Glyco_Count: number | null;
  VL_Glyco_Sites: string;

  // Stage 3 Authoritative AF3 Structural Fidelity (AF3_* columns only)
  AF3_DockQ: number | null;
  AF3_total_CDR_RMSD: number | null;
  AF3_total_CDR_CA_RMSD: number | null;
  AF3_pLDDT: number | null;
  AF3_pTM: number | null;
  AF3_ipTM: number | null;
  AF3_iRMSD: number | null;
  AF3_LRMSD: number | null;
  AF3_fnat: number | null;

  // ProGen2 Language Model Naturalness (Cols 30-32)
  ProGen2_VH_PPL: number | null;
  ProGen2_VL_PPL: number | null;
  ProGen2_Perplexity: number | null;

  // NetMHCIIpan Immunogenicity / ADA (Cols 33-36)
  VH_DRB1_Score: number | null;
  VL_DRB1_Score: number | null;
  Global_DRB1_Score: number | null;
  Predicted_ADA_Rate: number | null;

  // Humanness & Germline Assignment (Cols 37-43)
  Germline_Content: number | null; // 0-100%
  Heavy_Germline_Content: number | null; // 0-100%
  Light_Germline_Content: number | null; // 0-100%
  Heavy_V_Germline?: string;
  Heavy_J_Germline?: string;
  Light_V_Germline?: string;
  Light_J_Germline?: string;

  // Sequences & OASis
  VH: string;
  VL: string;
  OASis_Percentile: number | null; // 0-100%
  OASis_Identity: number | null; // 0-100%

  // Stage 3 6 Sub-CDR RMSDs (AF3_* All-Atom & C-alpha only)
  AF3_VH_CDR1_RMSD: number | null;
  AF3_VH_CDR2_RMSD: number | null;
  AF3_VH_CDR3_RMSD: number | null;
  AF3_VL_CDR1_RMSD: number | null;
  AF3_VL_CDR2_RMSD: number | null;
  AF3_VL_CDR3_RMSD: number | null;
  AF3_VH_CDR1_CA_RMSD: number | null;
  AF3_VH_CDR2_CA_RMSD: number | null;
  AF3_VH_CDR3_CA_RMSD: number | null;
  AF3_VL_CDR1_CA_RMSD: number | null;
  AF3_VL_CDR2_CA_RMSD: number | null;
  AF3_VL_CDR3_CA_RMSD: number | null;

  // Stage 3 AF3 PDB reference paths from CSV
  AF3_template?: string;
  AF3_predict?: string;

  isBaseline: boolean;
  baselineType?: 'Parental_Murine' | 'Humanized_Original';
  raw: Record<string, string>;
}

export interface DocxRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  color?: string;
  bgColor?: string;
  isMono?: boolean;
  fontSizePt?: number;
}

export interface DocxParagraphBlock {
  type: 'paragraph';
  id?: string;
  headingLevel?: 0 | 1 | 2 | 3 | 4;
  align?: 'left' | 'center' | 'right';
  isCodeLike?: boolean;
  runs: DocxRun[];
}

export interface DocxImageBlock {
  type: 'image';
  src: string;
  alt: string;
}

export interface DocxTableCell {
  bgColor?: string;
  paragraphs: Array<{
    runs: DocxRun[];
    align?: 'left' | 'center' | 'right';
  }>;
}

export interface DocxTableBlock {
  type: 'table';
  rows: DocxTableCell[][];
}

export type DocxBlock = DocxParagraphBlock | DocxImageBlock | DocxTableBlock;

export interface WordPreviewDocument {
  fileName: string;
  fileSizeBytes?: number;
  outline: Array<{ id: string; title: string; level: 0 | 1 | 2 | 3 }>;
  blocks: DocxBlock[];
  stats: {
    headings: number;
    tables: number;
    images: number;
    paragraphs: number;
  };
}

