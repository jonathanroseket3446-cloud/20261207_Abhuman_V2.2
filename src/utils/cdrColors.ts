/**
 * Unified Global FR / CDR / 0001 Parental / Back-Mutation Color System for AbHumanize Studio.
 * Shared 1:1 across:
 *  - Stage 3 3D PDB Superposition (PdbSuperpositionViewer)
 *  - Pipeline Submission Alignment Inspector (AlignmentInspector)
 *  - Analytics 3-Track Sequence Viewer & Domain Bar (ResultsDashboard)
 *  - Stage 3 CDR Sub-Loop Heatmap (DreamteamChartsPanel)
 *  - Word Report 3-Track Sequence Alignments (WordReportViewer)
 */

export interface CdrColorToken {
  key: 'VH_CDR1' | 'VH_CDR2' | 'VH_CDR3' | 'VL_CDR1' | 'VL_CDR2' | 'VL_CDR3';
  chain: 'VH' | 'VL';
  cdrName: 'CDR1' | 'CDR2' | 'CDR3';
  shortLabel: string;
  vhhShortLabel: string;
  hex: string; // Primary 3D cartoon / accent border color
  bgHex: string; // Soft light tint for sequence/domain chips
  textHex: string; // High-contrast text color on bgHex
  borderHex: string; // Crisp border color
}

export interface FrColorToken {
  hexLight: string;
  hexDark: string;
  bgHex: string;
  subtleBgHex: string;
  textHex: string;
  borderHex: string;
}

export const FR_COLOR_MAP: Record<'VH' | 'VL', FrColorToken> = {
  VH: {
    hexLight: '#2563EB', // Electric Cobalt (3D VH/VHH FR)
    hexDark: '#3B82F6',
    bgHex: '#EFF6FF', // Cool Glacier Blue (Domain bar & FR header tint)
    subtleBgHex: '#F8FAFC', // Ultra-light cool tint for FR sequence residues
    textHex: '#1E40AF',
    borderHex: '#BFDBFE',
  },
  VL: {
    hexLight: '#0284C7', // Crisp Sky Blue (3D VL FR)
    hexDark: '#38BDF8',
    bgHex: '#F0F9FF', // Cool Sky tint
    subtleBgHex: '#F8FAFC',
    textHex: '#075985',
    borderHex: '#BAE6FD',
  },
};

export const FRAMEWORK_COLORS = {
  VH_LIGHT: FR_COLOR_MAP.VH.hexLight,
  VH_DARK: FR_COLOR_MAP.VH.hexDark,
  VL_LIGHT: FR_COLOR_MAP.VL.hexLight,
  VL_DARK: FR_COLOR_MAP.VL.hexDark,
  // Unmistakable dedicated Warm Amber-Orange for 0001 Parental (zero overlap with FR Blues or any CDR color)
  PARENTAL_LIGHT: '#EA580C',
  PARENTAL_DARK: '#FB923C',
  PARENTAL_GHOST_LIGHT: '#EA580C',
  PARENTAL_GHOST_DARK: '#FB923C',
  PARENTAL_ACCENT: '#EA580C',
  BACKMUT_EMERALD: '#059669',
} as const;

export const CDR_COLOR_MAP: Record<CdrColorToken['key'], CdrColorToken> = {
  VH_CDR1: {
    key: 'VH_CDR1',
    chain: 'VH',
    cdrName: 'CDR1',
    shortLabel: 'CDR-H1',
    vhhShortLabel: 'CDR1',
    hex: '#E11D48', // Crimson Rose
    bgHex: '#FFE4E6',
    textHex: '#9F1239',
    borderHex: '#FB7185',
  },
  VH_CDR2: {
    key: 'VH_CDR2',
    chain: 'VH',
    cdrName: 'CDR2',
    shortLabel: 'CDR-H2',
    vhhShortLabel: 'CDR2',
    hex: '#7C3AED', // Royal Violet
    bgHex: '#EDE9FE',
    textHex: '#5B21B6',
    borderHex: '#A78BFA',
  },
  VH_CDR3: {
    key: 'VH_CDR3',
    chain: 'VH',
    cdrName: 'CDR3',
    shortLabel: 'CDR-H3',
    vhhShortLabel: 'CDR3',
    hex: '#C026D3', // Deep Fuchsia-Magenta (Primary antigen-binding loop)
    bgHex: '#FAE8FF',
    textHex: '#86198F',
    borderHex: '#E879F9',
  },
  VL_CDR1: {
    key: 'VL_CDR1',
    chain: 'VL',
    cdrName: 'CDR1',
    shortLabel: 'CDR-L1',
    vhhShortLabel: 'CDR-L1',
    hex: '#0D9488', // Teal Mint
    bgHex: '#CCFBF1',
    textHex: '#115E59',
    borderHex: '#2DD4BF',
  },
  VL_CDR2: {
    key: 'VL_CDR2',
    chain: 'VL',
    cdrName: 'CDR2',
    shortLabel: 'CDR-L2',
    vhhShortLabel: 'CDR-L2',
    hex: '#4F46E5', // Indigo
    bgHex: '#E0E7FF',
    textHex: '#3730A3',
    borderHex: '#818CF8',
  },
  VL_CDR3: {
    key: 'VL_CDR3',
    chain: 'VL',
    cdrName: 'CDR3',
    shortLabel: 'CDR-L3',
    vhhShortLabel: 'CDR-L3',
    hex: '#DB2777', // Vivid Pink-Rose
    bgHex: '#FCE7F3',
    textHex: '#9D174D',
    borderHex: '#F472B6',
  },
};

export function getCdrColorToken(chain: 'VH' | 'VL', cdrName: string): CdrColorToken {
  const norm = cdrName.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (chain === 'VH') {
    if (norm.includes('1')) return CDR_COLOR_MAP.VH_CDR1;
    if (norm.includes('2')) return CDR_COLOR_MAP.VH_CDR2;
    return CDR_COLOR_MAP.VH_CDR3;
  }
  if (norm.includes('1')) return CDR_COLOR_MAP.VL_CDR1;
  if (norm.includes('2')) return CDR_COLOR_MAP.VL_CDR2;
  return CDR_COLOR_MAP.VL_CDR3;
}

export function getFrColorToken(chain: 'VH' | 'VL'): FrColorToken {
  return FR_COLOR_MAP[chain];
}

/**
 * CPK element-based sidechain atomic colors for Candidate Back-Mutation Ball-and-Stick
 * and unmistakable 0001 Parental Reference Ball-and-Stick.
 */
export function getCandidateAtomColor(elem?: string): string {
  const e = (elem || 'C').toUpperCase();
  if (e === 'N') return '#2563EB'; // Nitrogen = Electric Blue
  if (e === 'O') return '#EF4444'; // Oxygen = Crimson Red
  if (e === 'S') return '#EAB308'; // Sulfur = Bright Gold
  if (e === 'H') return '#E2E8F0';
  return '#059669'; // Candidate Carbon = Vivid Emerald
}

export function getParentalGhostAtomColor(elem?: string): string {
  const e = (elem || 'C').toUpperCase();
  if (e === 'N') return '#1D4ED8'; // Nitrogen = Deep Blue
  if (e === 'O') return '#DC2626'; // Oxygen = Deep Red
  if (e === 'S') return '#CA8A04'; // Sulfur = Gold
  if (e === 'H') return '#FED7AA';
  return '#EA580C'; // 0001 Parental Carbon = Unmistakable Warm Amber-Orange
}

/**
 * AlphaFold3 standard pLDDT confidence color ramp from PDB B-factor column (0-100).
 */
export function getPlddtColor(bFactor?: number): string {
  const v = typeof bFactor === 'number' && Number.isFinite(bFactor) ? bFactor : 90;
  const score = v <= 1.05 ? v * 100 : v;
  if (score >= 90) return '#0053D6'; // Very high confidence
  if (score >= 70) return '#0EA5E9'; // Confident
  if (score >= 50) return '#F59E0B'; // Low confidence
  return '#EA580C'; // Very low confidence
}
