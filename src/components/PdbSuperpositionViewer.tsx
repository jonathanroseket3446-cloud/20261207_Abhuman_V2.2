import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Atom,
  Camera,
  Compass,
  Download,
  Droplets,
  Eye,
  EyeOff,
  Focus,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Moon,
  Palette,
  Pin,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Ruler,
  Sparkles,
  Sun,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { BackMutationSite, CandidateRow } from '../types';
import { CdrInterval, KabschResult, superposeCandidateOntoParental } from '../utils/kabsch';
import {
  CdrColorToken,
  FRAMEWORK_COLORS,
  getCandidateAtomColor,
  getCdrColorToken,
  getParentalGhostAtomColor,
  getPlddtColor,
} from '../utils/cdrColors';
import InfoTooltip from './InfoTooltip';

export interface OverlayStructureItem {
  id: string;
  label: string;
  row?: CandidateRow;
  pdb: string | null;
  fileName?: string;
  loading?: boolean;
  error?: string | null;
  isLocalUpload?: boolean;
}

interface PdbSuperpositionViewerProps {
  candidate: CandidateRow | null;
  parentalPdb: string | null;
  candidatePdb: string | null;
  parentalFile?: string;
  candidateFile?: string;
  sourceStage?: string;
  isApproximateDemo?: boolean;
  demoNote?: string;
  isVhh?: boolean;
  loading: boolean;
  error: string | null;
  cdrs: { vh: CdrInterval[]; vl: CdrInterval[] };
  mutations: BackMutationSite[];
  parentalDiffSites?: BackMutationSite[];
  allCandidates?: CandidateRow[];
  overlayStructures?: OverlayStructureItem[];
  onToggleOverlayCandidate?: (row: CandidateRow) => void;
  onRemoveOverlay?: (id: string) => void;
  onClearOverlays?: () => void;
  onUploadLocalOverlayPdb?: (fileName: string, pdbText: string) => void;
}

type ColorScheme = 'cdr' | 'chains' | 'plddt';
type CdrStickColorMode = 'cdr' | 'structure' | 'cpk' | 'plddt' | 'custom';
type CdrStickThickness = 'thin' | 'medium' | 'bold';
type SurfaceColorMode = 'hydrophobicity' | 'cdr' | 'structure' | 'plddt';
type SurfaceScope = 'primary' | 'paratope' | 'all';
type ChainFilter = 'ALL' | 'A' | 'B';
type StructureStyle = 'cartoon' | 'tube' | 'line';
type ScenePresetId = 'standard' | 'rotamers' | 'af3qa' | 'hydrophobic';

interface SceneStructureEntry {
  id: string;
  label: string;
  subLabel?: string;
  kind: 'parental' | 'primary' | 'overlay';
  pdb: string | null;
  fileName?: string;
  loading?: boolean;
  error?: string | null;
  row?: CandidateRow;
  isLocalUpload?: boolean;
  chains: string[];
}

interface StructureVisualConfig {
  visible: boolean;
  opacity: number;
  style: StructureStyle;
  colorMode: ColorScheme;
  showCdrSticks: boolean;
  cdrStickColor: string;
  chainColors: Record<string, string>;
}

interface HoveredAtomInfo {
  modelLabel: string;
  modelColor: string;
  chain: string;
  resn: string;
  resi: number;
  atom: string;
  bFactor?: number;
  region: string;
}

interface AtomAnchor {
  entryId: string;
  modelLabel: string;
  chain: string;
  resn: string;
  resi: number;
  atom: string;
  region: string;
  x: number;
  y: number;
  z: number;
}

interface MeasuredDistance {
  id: string;
  a: AtomAnchor;
  b: AtomAnchor;
  distance: number;
}

interface PinnedAtomLabel {
  id: string;
  entryId: string;
  modelLabel: string;
  chain: string;
  resn: string;
  resi: number;
  region: string;
  x: number;
  y: number;
  z: number;
}

const ALL_CDR_VISIBLE_DEFAULT: Record<CdrColorToken['key'], boolean> = {
  VH_CDR1: true,
  VH_CDR2: true,
  VH_CDR3: true,
  VL_CDR1: true,
  VL_CDR2: true,
  VL_CDR3: true,
};

const DEFAULT_STRUCTURE_PALETTES: Array<{ A: string; B: string; extra: string[] }> = [
  { A: '#EA580C', B: '#F59E0B', extra: ['#D97706', '#B45309', '#9A3412'] }, // 0001 Parental: Amber-Orange
  { A: '#2563EB', B: '#0891B2', extra: ['#0284C7', '#1D4ED8', '#0369A1'] }, // Primary Candidate: Cobalt / Cyan
  { A: '#059669', B: '#14B8A6', extra: ['#10B981', '#0D9488', '#047857'] }, // Overlay 1: Emerald / Teal
  { A: '#7C3AED', B: '#C026D3', extra: ['#9333EA', '#6D28D9', '#A21CAF'] }, // Overlay 2: Violet / Fuchsia
  { A: '#E11D48', B: '#FB7185', extra: ['#BE123C', '#F43F5E', '#9F1239'] }, // Overlay 3: Rose / Coral
  { A: '#CA8A04', B: '#65A30D', extra: ['#A16207', '#4D7C0F', '#84CC16'] }, // Overlay 4: Gold / Olive
  { A: '#475569', B: '#64748B', extra: ['#334155', '#0F766E', '#4F46E5'] }, // Overlay 5+: Slate
];

const DEFAULT_CUSTOM_STICK_COLORS = [
  '#EA580C', // 0001 Parental: Amber-Orange
  '#059669', // Primary Candidate: Vivid Emerald
  '#2563EB', // Overlay 1: Cobalt
  '#C026D3', // Overlay 2: Fuchsia
  '#E11D48', // Overlay 3: Crimson
  '#0891B2', // Overlay 4: Cyan
  '#CA8A04', // Overlay 5+: Gold
];

const QUICK_CHAIN_SWATCHES = [
  '#2563EB',
  '#0891B2',
  '#EA580C',
  '#F59E0B',
  '#059669',
  '#14B8A6',
  '#7C3AED',
  '#E11D48',
  '#65A30D',
  '#475569',
];

// Kyte-Doolittle hydropathy + aromatic exposure color mapping for developability surface inspection
// Matches UI legends: Crimson-Red = Strong Hydrophobic, Warm Amber = Aromatic/Mod Hydrophobic, Cool Slate = Neutral, Sky-Blue = Hydrophilic
const KYTE_DOOLITTLE: Record<string, number> = {
  ILE: 4.5, VAL: 4.2, LEU: 3.8, PHE: 2.8, CYS: 2.5, MET: 1.9, ALA: 1.8,
  GLY: -0.4, THR: -0.7, SER: -0.8, TRP: -0.9, TYR: -1.3, PRO: -1.6,
  HIS: -3.2, GLU: -3.5, GLN: -3.5, ASP: -3.5, ASN: -3.5, LYS: -3.9, ARG: -4.5,
};

function getKyteDoolittleColor(resn?: string): string {
  const key = (resn || '').toUpperCase().trim();
  const kd = KYTE_DOOLITTLE[key] ?? 0;
  // Strongly hydrophobic aliphatic/Phe core residues -> Crimson Red
  if (kd >= 2.8) return '#DC2626';
  // Exposed aromatic Trp/Tyr (key TAP PSH contributors) & moderately hydrophobic -> Warm Amber
  if (key === 'TRP' || key === 'TYR' || kd >= 1.5) return '#F59E0B';
  // Strongly hydrophilic / charged polar -> Deep Sky Blue
  if (kd <= -3.0) return '#0284C7';
  // Mildly hydrophilic -> Light Sky Blue
  if (kd <= -1.0) return '#7DD3FC';
  return '#E2E8F0'; // Neutral cool slate
}

function extractPdbChains(pdbText: string | null, isVhh: boolean, isLocalUpload?: boolean): string[] {
  if (!pdbText) return isVhh ? ['A'] : ['A', 'B'];
  const seen = new Set<string>();
  const lines = pdbText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.startsWith('ATOM  ') && line.length > 21) {
      const ch = (line[21] || 'A').trim() || 'A';
      if (isVhh && !isLocalUpload && ch === 'B') continue;
      seen.add(ch);
    }
  }
  const list = Array.from(seen);
  if (list.length === 0) return isVhh ? ['A'] : ['A', 'B'];
  return list;
}

function getDefaultChainColor(
  paletteIdx: number,
  chain: string,
  chainIdx: number,
  kind: 'parental' | 'primary' | 'overlay',
  darkCanvas: boolean
): string {
  const pal = DEFAULT_STRUCTURE_PALETTES[paletteIdx % DEFAULT_STRUCTURE_PALETTES.length];
  if (kind === 'parental') {
    if (chain === 'A') return darkCanvas ? FRAMEWORK_COLORS.PARENTAL_DARK : pal.A;
    if (chain === 'B') return darkCanvas ? '#FBBF24' : pal.B;
  }
  if (chain === 'A') return pal.A;
  if (chain === 'B') return pal.B;
  return pal.extra[chainIdx % pal.extra.length];
}

function formatChainDisplay(chain: string, isVhh: boolean, isLocalUpload?: boolean): string {
  if (!isLocalUpload) {
    if (chain === 'A') return isVhh ? 'VHH (A)' : 'VH (A)';
    if (chain === 'B') return 'VL (B)';
  }
  return `Chain ${chain}`;
}

function formatShortCandidateLabel(row: CandidateRow): string {
  if (row.baselineType === 'Parental_Murine') return '0001 Parental';
  if (row.baselineType === 'Humanized_Original') return '0002 Humanized';
  const num = String(Number(row.CleanNo) || row.No).padStart(4, '0');
  return `#${num} · K=${row.Mut_Count}`;
}

function classifyRegion(
  chain: string,
  resi: number,
  cdrs: { vh: CdrInterval[]; vl: CdrInterval[] },
  isVhh: boolean
): string {
  const list = chain === 'B' ? cdrs.vl : cdrs.vh;
  const hit = list.find((c) => resi >= c.start && resi <= c.end);
  if (hit) {
    if (isVhh) return hit.name;
    return `${chain === 'B' ? 'VL' : 'VH'}-${hit.name}`;
  }
  return isVhh ? 'VHH-FR' : chain === 'B' ? 'VL-FR' : 'VH-FR';
}

export default function PdbSuperpositionViewer({
  candidate,
  parentalPdb,
  candidatePdb,
  parentalFile,
  candidateFile,
  sourceStage,
  isApproximateDemo,
  demoNote,
  isVhh: isVhhProp,
  loading,
  error,
  cdrs,
  mutations,
  parentalDiffSites = [],
  allCandidates = [],
  overlayStructures = [],
  onToggleOverlayCandidate,
  onRemoveOverlay,
  onClearOverlays,
  onUploadLocalOverlayPdb,
}: PdbSuperpositionViewerProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<any>(null);
  const threeDmolRef = useRef<any>(null);
  const lastSceneSigRef = useRef<string>('');
  const localFileInputRef = useRef<HTMLInputElement>(null);

  // Decoupled 4-tier WebGL rendering refs (zero PDB re-parsing / zero surface re-meshing on style/opacity tweaks)
  const modelsByIdRef = useRef<Record<string, any>>({});
  const surfaceHandlesRef = useRef<
    Array<{ entryId: string; isLocalUpload?: boolean; surfid: number | null; promise: any }>
  >([]);
  const renderRafRef = useRef<number | null>(null);
  const [modelsVersion, setModelsVersion] = useState(0);

  // Global molecular representation controls
  const [activePreset, setActivePreset] = useState<ScenePresetId | null>('standard');
  const [showAtomicMuts, setShowAtomicMuts] = useState(true);
  const [showCdrSidechains, setShowCdrSidechains] = useState(false);
  const [showCdrPaletteBar, setShowCdrPaletteBar] = useState(false);
  const [showContacts, setShowContacts] = useState(false);
  const [showLabels, setShowLabels] = useState(true);
  const [dimFramework, setDimFramework] = useState(false);
  const [isExpandedCanvas, setIsExpandedCanvas] = useState(false);
  // Target scope for the top [CDR Colors | Chain Colors | AF3 pLDDT] toolbar ('primary' | 'parental' | overlayId | 'ALL')
  const [colorScopeId, setColorScopeId] = useState<string>('primary');
  const [chainFilter, setChainFilter] = useState<ChainFilter>('ALL');
  const [isSpinning, setIsSpinning] = useState(false);
  const [darkCanvas, setDarkCanvas] = useState(false);
  const [showOverlayManager, setShowOverlayManager] = useState(true);
  const [selectedAddCandidateKey, setSelectedAddCandidateKey] = useState('');

  // CDR Sticks color, loop filter & style controls
  const [cdrStickColorMode, setCdrStickColorMode] = useState<CdrStickColorMode>('cdr');
  const [cdrStickCpkHetero, setCdrStickCpkHetero] = useState<boolean>(true);
  const [cdrStickSidechainOnly, setCdrStickSidechainOnly] = useState<boolean>(true);
  const [cdrStickThickness, setCdrStickThickness] = useState<CdrStickThickness>('medium');
  const [visibleCdrSticks, setVisibleCdrSticks] = useState<Record<CdrColorToken['key'], boolean>>(
    ALL_CDR_VISIBLE_DEFAULT
  );
  const [customCdrColors, setCustomCdrColors] = useState<Partial<Record<CdrColorToken['key'], string>>>({});

  // Molecular Surface controls
  const [showSurface, setShowSurface] = useState(false);
  const [surfaceColorMode, setSurfaceColorMode] = useState<SurfaceColorMode>('hydrophobicity');
  const [surfaceScope, setSurfaceScope] = useState<SurfaceScope>('paratope');
  const [surfaceOpacity, setSurfaceOpacity] = useState<number>(0.45);

  // Interactive 3D Distance Measurement & Click-to-Pin Residue Labels
  const [measureMode, setMeasureMode] = useState(false);
  const [pendingMeasureAtom, setPendingMeasureAtom] = useState<AtomAnchor | null>(null);
  const [measurements, setMeasurements] = useState<MeasuredDistance[]>([]);
  const [pinnedLabels, setPinnedLabels] = useState<PinnedAtomLabel[]>([]);
  const measureModeRef = useRef<boolean>(false);
  const pendingMeasureAtomRef = useRef<AtomAnchor | null>(null);
  pendingMeasureAtomRef.current = pendingMeasureAtom;
  useEffect(() => {
    measureModeRef.current = measureMode;
    if (!measureMode) setPendingMeasureAtom(null);
  }, [measureMode]);

  // Dynamic reference anchor ID (defaults to 'parental', can be switched to any loaded structure)
  const [referenceId, setReferenceId] = useState<string>('parental');

  // Per-structure visual overrides (visibility, opacity, style, independent colorMode, CDR sticks toggle, custom stick color, per-chain colors)
  const [visualConfigs, setVisualConfigs] = useState<Record<string, Partial<StructureVisualConfig>>>(
    {}
  );
  const [openSwatchTarget, setOpenSwatchTarget] = useState<{ entryId: string; chain: string } | null>(
    null
  );

  const [activeFocus, setActiveFocus] = useState<string>('ALL');
  const [hoveredAtom, setHoveredAtom] = useState<HoveredAtomInfo | null>(null);
  const [viewerReady, setViewerReady] = useState(false);

  const isVhh = isVhhProp ?? (!candidate?.VL && cdrs.vl.length === 0);
  const isSameAsParental = candidate?.baselineType === 'Parental_Murine';
  const isHumanizedBaseline = candidate?.baselineType === 'Humanized_Original';

  // Coalesce rapid WebGL renders (slider drags, color pickers) into a single animation frame
  const scheduleRender = useCallback(() => {
    if (renderRafRef.current !== null) return;
    renderRafRef.current = window.requestAnimationFrame(() => {
      renderRafRef.current = null;
      const viewer = viewerRef.current;
      if (viewer) {
        try {
          viewer.render();
        } catch {
          // ignore
        }
      }
    });
  }, []);

  useEffect(() => {
    return () => {
      if (renderRafRef.current !== null) {
        window.cancelAnimationFrame(renderRafRef.current);
      }
    };
  }, []);

  // Keyboard Escape closed-loop UX: close swatch popover -> cancel pending measurement -> exit measure mode -> shrink canvas
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (openSwatchTarget) {
        setOpenSwatchTarget(null);
      } else if (pendingMeasureAtom) {
        setPendingMeasureAtom(null);
      } else if (measureMode) {
        setMeasureMode(false);
      } else if (isExpandedCanvas) {
        setIsExpandedCanvas(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [openSwatchTarget, pendingMeasureAtom, measureMode, isExpandedCanvas]);

  // Close chain swatch popover cleanly when clicking anywhere outside
  useEffect(() => {
    if (!openSwatchTarget) return;
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && target.closest('[data-swatch-popover="true"]')) return;
      setOpenSwatchTarget(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [openSwatchTarget]);

  const shortNo = candidate
    ? String(Number(candidate.CleanNo) || candidate.No).padStart(4, '0')
    : '—';

  const primaryCandidateKey = candidate ? `${candidate.CleanNo || candidate.No}_${candidate.Name}` : '';

  // Build unified ordered list of all structures participating in the 3D superposition
  const sceneEntries = useMemo<SceneStructureEntry[]>(() => {
    const entries: SceneStructureEntry[] = [];

    if (parentalPdb) {
      entries.push({
        id: 'parental',
        label: '0001 Parental',
        subLabel: 'Murine Reference',
        kind: 'parental',
        pdb: parentalPdb,
        fileName: parentalFile,
        chains: extractPdbChains(parentalPdb, isVhh, false),
      });
    }

    if (candidate && !isSameAsParental && candidatePdb) {
      entries.push({
        id: 'primary',
        label: formatShortCandidateLabel(candidate),
        subLabel: candidate.Name,
        kind: 'primary',
        pdb: candidatePdb,
        fileName: candidateFile,
        row: candidate,
        chains: extractPdbChains(candidatePdb, isVhh, false),
      });
    }

    for (const ov of overlayStructures) {
      // Avoid duplicating 0001 Parental or the currently active Primary candidate
      if (ov.row?.baselineType === 'Parental_Murine' && parentalPdb) continue;
      if (
        ov.row &&
        candidate &&
        `${ov.row.CleanNo || ov.row.No}_${ov.row.Name}` === primaryCandidateKey
      ) {
        continue;
      }
      entries.push({
        id: ov.id,
        label: ov.label,
        subLabel: ov.row?.Name || ov.fileName,
        kind: 'overlay',
        pdb: ov.pdb,
        fileName: ov.fileName,
        loading: ov.loading,
        error: ov.error,
        row: ov.row,
        isLocalUpload: ov.isLocalUpload,
        chains: extractPdbChains(ov.pdb, isVhh, ov.isLocalUpload),
      });
    }

    return entries;
  }, [
    parentalPdb,
    parentalFile,
    candidate,
    isSameAsParental,
    candidatePdb,
    candidateFile,
    overlayStructures,
    primaryCandidateKey,
    isVhh,
  ]);

  // Resolve active reference structure (falls back to 'parental' or first entry with PDB)
  const effectiveReference = useMemo<SceneStructureEntry | null>(() => {
    const exact = sceneEntries.find((e) => e.id === referenceId && e.pdb);
    if (exact) return exact;
    const parental = sceneEntries.find((e) => e.id === 'parental' && e.pdb);
    if (parental) return parental;
    return sceneEntries.find((e) => e.pdb) || null;
  }, [sceneEntries, referenceId]);

  // Keep referenceId synced if referenced overlay was removed
  useEffect(() => {
    if (effectiveReference && effectiveReference.id !== referenceId) {
      setReferenceId(effectiveReference.id);
    }
  }, [effectiveReference, referenceId]);

  // Resolve active color toolbar scope (keeps single-structure changes isolated by default; 'ALL' applies globally)
  const effectiveColorScopeId = useMemo<string>(() => {
    if (colorScopeId === 'ALL') return 'ALL';
    if (sceneEntries.some((e) => e.id === colorScopeId)) return colorScopeId;
    if (sceneEntries.some((e) => e.id === 'primary')) return 'primary';
    return sceneEntries[0]?.id || 'ALL';
  }, [colorScopeId, sceneEntries]);

  useEffect(() => {
    if (effectiveColorScopeId !== colorScopeId) {
      setColorScopeId(effectiveColorScopeId);
    }
  }, [effectiveColorScopeId, colorScopeId]);

  const resolveCdrHex = (chain: 'VH' | 'VL', cdrName: string): string => {
    const tok = getCdrColorToken(chain, cdrName);
    return customCdrColors[tok.key] || tok.hex;
  };

  // Helper to resolve effective visual settings for any entry
  const getEntryVisual = (entry: SceneStructureEntry, index: number): StructureVisualConfig => {
    const override = visualConfigs[entry.id] || {};
    const paletteIdx =
      entry.kind === 'parental' ? 0 : entry.kind === 'primary' ? 1 : Math.max(2, index);

    const defaultChainColors: Record<string, string> = {};
    entry.chains.forEach((ch, cIdx) => {
      defaultChainColors[ch] = getDefaultChainColor(paletteIdx, ch, cIdx, entry.kind, darkCanvas);
    });

    const isPrimaryLike =
      entry.kind === 'primary' ||
      (entry.kind === 'parental' && isSameAsParental && sceneEntries.length === 1);

    const defaultOpacity =
      entry.kind === 'parental'
        ? isSameAsParental && sceneEntries.length === 1
          ? 1.0
          : 0.72
        : entry.kind === 'primary'
          ? 1.0
          : 0.88;

    const defaultColorMode: ColorScheme = entry.isLocalUpload
      ? 'chains'
      : isPrimaryLike
        ? 'cdr'
        : 'chains';

    const defaultShowCdrSticks = !entry.isLocalUpload && (entry.kind === 'primary' || entry.kind === 'parental');
    const defaultCdrStickColor =
      DEFAULT_CUSTOM_STICK_COLORS[paletteIdx % DEFAULT_CUSTOM_STICK_COLORS.length];

    return {
      visible: override.visible ?? true,
      opacity: override.opacity ?? defaultOpacity,
      style: override.style ?? 'cartoon',
      colorMode: override.colorMode ?? defaultColorMode,
      showCdrSticks: override.showCdrSticks ?? defaultShowCdrSticks,
      cdrStickColor: override.cdrStickColor ?? defaultCdrStickColor,
      chainColors: { ...defaultChainColors, ...(override.chainColors || {}) },
    };
  };

  // Closed-loop coordinate hygiene: clear stale 3D measurements/pins when candidate or Kabsch reference changes
  useEffect(() => {
    setPendingMeasureAtom(null);
    setMeasurements([]);
    setPinnedLabels([]);
    setHoveredAtom(null);
  }, [primaryCandidateKey, effectiveReference?.id]);

  // Closed-loop pruning: remove stale pins, measurements & visualConfigs when an overlay structure is removed
  useEffect(() => {
    const validIds = new Set(sceneEntries.map((e) => e.id));
    setMeasurements((prev) => {
      const next = prev.filter((m) => validIds.has(m.a.entryId) && validIds.has(m.b.entryId));
      return next.length === prev.length ? prev : next;
    });
    setPinnedLabels((prev) => {
      const next = prev.filter((p) => validIds.has(p.entryId));
      return next.length === prev.length ? prev : next;
    });
    setPendingMeasureAtom((prev) => (prev && !validIds.has(prev.entryId) ? null : prev));
    setVisualConfigs((prev) => {
      let changed = false;
      const next: Record<string, Partial<StructureVisualConfig>> = {};
      for (const [id, cfg] of Object.entries(prev)) {
        if (validIds.has(id)) {
          next[id] = cfg;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [sceneEntries]);

  const updateEntryVisual = (
    entryId: string,
    patch: Partial<Omit<StructureVisualConfig, 'chainColors'>> & {
      chainColorPatch?: Record<string, string>;
    }
  ) => {
    setActivePreset(null);
    setVisualConfigs((prev) => {
      const cur = prev[entryId] || {};
      const next: Partial<StructureVisualConfig> = {
        ...cur,
        ...(patch.visible !== undefined ? { visible: patch.visible } : {}),
        ...(patch.opacity !== undefined ? { opacity: patch.opacity } : {}),
        ...(patch.style !== undefined ? { style: patch.style } : {}),
        ...(patch.colorMode !== undefined ? { colorMode: patch.colorMode } : {}),
        ...(patch.showCdrSticks !== undefined ? { showCdrSticks: patch.showCdrSticks } : {}),
        ...(patch.cdrStickColor !== undefined ? { cdrStickColor: patch.cdrStickColor } : {}),
      };
      if (patch.chainColorPatch) {
        next.chainColors = { ...(cur.chainColors || {}), ...patch.chainColorPatch };
      }
      return { ...prev, [entryId]: next };
    });
  };

  // Solo / Un-solo one structure cleanly when inspecting multiple overlays
  const soloEntry = (targetId: string) => {
    setActivePreset(null);
    const alreadySolo =
      sceneEntries.length > 1 &&
      sceneEntries.every((e, idx) => {
        const vis = getEntryVisual(e, idx).visible;
        return e.id === targetId ? vis : !vis;
      });

    setVisualConfigs((prev) => {
      const next = { ...prev };
      for (const entry of sceneEntries) {
        next[entry.id] = {
          ...(next[entry.id] || {}),
          visible: alreadySolo ? true : entry.id === targetId,
        };
      }
      return next;
    });
  };

  const showAllStructures = () => {
    setActivePreset(null);
    setVisualConfigs((prev) => {
      const next = { ...prev };
      for (const entry of sceneEntries) {
        next[entry.id] = { ...(next[entry.id] || {}), visible: true };
      }
      return next;
    });
  };

  // Apply colorScheme ('cdr' | 'chains' | 'plddt') ONLY to the chosen target scope (single structure or ALL)
  const applyColorSchemeToScope = (mode: ColorScheme) => {
    setActivePreset(null);
    if (effectiveColorScopeId === 'ALL') {
      setVisualConfigs((prev) => {
        const next = { ...prev };
        for (const entry of sceneEntries) {
          const resolvedMode: ColorScheme = entry.isLocalUpload && mode === 'cdr' ? 'chains' : mode;
          next[entry.id] = { ...(next[entry.id] || {}), colorMode: resolvedMode };
        }
        return next;
      });
    } else {
      const target = sceneEntries.find((e) => e.id === effectiveColorScopeId);
      const resolvedMode: ColorScheme = target?.isLocalUpload && mode === 'cdr' ? 'chains' : mode;
      updateEntryVisual(effectiveColorScopeId, { colorMode: resolvedMode });
    }
  };

  // Determine which button is highlighted in the top [CDR Colors | Chain Colors | AF3 pLDDT] control
  const activeScopeColorScheme: ColorScheme | 'mixed' = useMemo(() => {
    if (sceneEntries.length === 0) return 'cdr';
    if (effectiveColorScopeId !== 'ALL') {
      const idx = sceneEntries.findIndex((e) => e.id === effectiveColorScopeId);
      if (idx >= 0) {
        return getEntryVisual(sceneEntries[idx], idx).colorMode;
      }
    }
    const modes = new Set(sceneEntries.map((e, idx) => getEntryVisual(e, idx).colorMode));
    if (modes.size === 1) return Array.from(modes)[0];
    return 'mixed';
  }, [sceneEntries, effectiveColorScopeId, visualConfigs, darkCanvas, isSameAsParental]);

  const applyScenePreset = (preset: ScenePresetId) => {
    setActivePreset(preset);
    setChainFilter('ALL');
    if (preset === 'standard') {
      setVisualConfigs({});
      setCustomCdrColors({});
      setVisibleCdrSticks(ALL_CDR_VISIBLE_DEFAULT);
      setDimFramework(false);
      setShowAtomicMuts(true);
      setShowCdrSidechains(false);
      setShowCdrPaletteBar(false);
      setShowSurface(false);
      setShowContacts(false);
      setShowLabels(true);
      setMeasureMode(false);
      setCdrStickColorMode('cdr');
      setCdrStickCpkHetero(true);
      setCdrStickSidechainOnly(true);
      setCdrStickThickness('medium');
      if (viewerRef.current) {
        setActiveFocus('ALL');
        try {
          viewerRef.current.zoomTo({}, 350);
          scheduleRender();
        } catch {
          // ignore
        }
      }
      toast.success('Applied Standard CDR Superposition preset.');
    } else if (preset === 'rotamers') {
      setVisualConfigs((prev) => {
        const next = { ...prev };
        for (const entry of sceneEntries) {
          next[entry.id] = {
            ...(next[entry.id] || {}),
            visible: true,
            colorMode: 'chains',
            style: 'cartoon',
            opacity: entry.kind === 'parental' ? 0.85 : 1.0,
            showCdrSticks: !entry.isLocalUpload,
          };
        }
        return next;
      });
      setDimFramework(true);
      setShowAtomicMuts(false);
      setShowLabels(false);
      setShowContacts(false);
      setShowCdrSidechains(true);
      setCdrStickColorMode('structure');
      setCdrStickCpkHetero(true);
      setCdrStickSidechainOnly(true);
      setVisibleCdrSticks({
        VH_CDR1: false,
        VH_CDR2: false,
        VH_CDR3: true,
        VL_CDR1: false,
        VL_CDR2: false,
        VL_CDR3: false,
      });
      setShowSurface(false);
      const h3 = cdrs.vh.find((c) => c.name.toUpperCase() === 'CDR3');
      if (h3 && viewerRef.current) {
        const resis: number[] = [];
        for (let r = h3.start; r <= h3.end; r += 1) resis.push(r);
        const tok = getCdrColorToken('VH', h3.name);
        setActiveFocus(isVhh ? tok.vhhShortLabel : tok.shortLabel);
        try {
          viewerRef.current.zoomTo({ chain: 'A', resi: resis }, 420, true);
          scheduleRender();
        } catch {
          // ignore
        }
      }
      toast.success('Applied CDR-H3 Rotamer Compare preset (Dimmed FR + CDR-H3 Sidechains).');
    } else if (preset === 'af3qa') {
      setVisualConfigs((prev) => {
        const next = { ...prev };
        for (const entry of sceneEntries) {
          if (entry.kind === 'parental') {
            next[entry.id] = {
              ...(next[entry.id] || {}),
              visible: true,
              colorMode: 'chains',
              style: 'tube',
              opacity: 0.45,
              showCdrSticks: false,
            };
          } else {
            next[entry.id] = {
              ...(next[entry.id] || {}),
              visible: true,
              colorMode: 'plddt',
              style: 'cartoon',
              opacity: 1.0,
              showCdrSticks: !entry.isLocalUpload,
            };
          }
        }
        return next;
      });
      setDimFramework(false);
      setShowSurface(false);
      setShowContacts(false);
      setShowCdrSidechains(true);
      setCdrStickColorMode('plddt');
      setVisibleCdrSticks(ALL_CDR_VISIBLE_DEFAULT);
      toast.success('Applied AF3 pLDDT Confidence QA preset (Candidate pLDDT + Parental Reference Tube).');
    } else if (preset === 'hydrophobic') {
      setVisualConfigs((prev) => {
        const next = { ...prev };
        for (const entry of sceneEntries) {
          next[entry.id] = {
            ...(next[entry.id] || {}),
            visible: true,
          };
        }
        return next;
      });
      setDimFramework(false);
      setShowCdrPaletteBar(false);
      setShowSurface(true);
      setSurfaceColorMode('hydrophobicity');
      setSurfaceScope('paratope');
      setSurfaceOpacity(0.55);
      setShowCdrSidechains(false);
      setShowContacts(false);
      toast.success('Applied Paratope Hydrophobic Surface preset (Kyte-Doolittle developability check).');
    }
  };

  const resetAllChainColors = () => {
    setActivePreset(null);
    setVisualConfigs((prev) => {
      const next: Record<string, Partial<StructureVisualConfig>> = {};
      for (const [id, cfg] of Object.entries(prev)) {
        const {
          chainColors: _ignored,
          colorMode: _ignoredMode,
          cdrStickColor: _ignoredStick,
          ...rest
        } = cfg;
        next[id] = rest;
      }
      return next;
    });
    setCustomCdrColors({});
    setOpenSwatchTarget(null);
    toast.success('Reset chain, CDR loop, and per-structure CDR stick colors to defaults.');
  };

  const resetCdrStickStyle = () => {
    setActivePreset(null);
    setCdrStickColorMode('cdr');
    setCdrStickCpkHetero(true);
    setCdrStickSidechainOnly(true);
    setCdrStickThickness('medium');
    setVisibleCdrSticks(ALL_CDR_VISIBLE_DEFAULT);
    setCustomCdrColors({});
    setVisualConfigs((prev) => {
      const next: Record<string, Partial<StructureVisualConfig>> = {};
      for (const [id, cfg] of Object.entries(prev)) {
        const { cdrStickColor: _ignoredStick, ...rest } = cfg;
        next[id] = rest;
      }
      return next;
    });
    toast.success('Reset CDR sticks coloring, loop filters, and thickness to defaults.');
  };

  const applyCdrStickPresetFilter = (scope: 'all' | 'h3' | 'vh' | 'vl') => {
    setActivePreset(null);
    if (scope === 'all') {
      setVisibleCdrSticks(ALL_CDR_VISIBLE_DEFAULT);
    } else if (scope === 'h3') {
      setVisibleCdrSticks({
        VH_CDR1: false,
        VH_CDR2: false,
        VH_CDR3: true,
        VL_CDR1: false,
        VL_CDR2: false,
        VL_CDR3: false,
      });
    } else if (scope === 'vh') {
      setVisibleCdrSticks({
        VH_CDR1: true,
        VH_CDR2: true,
        VH_CDR3: true,
        VL_CDR1: false,
        VL_CDR2: false,
        VL_CDR3: false,
      });
    } else {
      setVisibleCdrSticks({
        VH_CDR1: false,
        VH_CDR2: false,
        VH_CDR3: false,
        VL_CDR1: true,
        VL_CDR2: true,
        VL_CDR3: true,
      });
    }
  };

  // Effective atomic sites to display for primary candidate vs 0001
  const displayedSites = useMemo<BackMutationSite[]>(() => {
    const raw = isSameAsParental || isHumanizedBaseline ? parentalDiffSites : mutations;
    return raw.filter((s) => !(isVhh && s.pdbChain === 'B'));
  }, [isSameAsParental, isHumanizedBaseline, parentalDiffSites, mutations, isVhh]);

  const effectiveChainFilter: ChainFilter = isVhh ? 'A' : chainFilter;

  // Compute Kabsch Framework-anchored 3D superposition for EVERY structure against effectiveReference
  const kabschById = useMemo<Record<string, KabschResult>>(() => {
    const result: Record<string, KabschResult> = {};
    if (!effectiveReference?.pdb) return result;

    for (const entry of sceneEntries) {
      if (!entry.pdb) continue;
      if (entry.id === effectiveReference.id) {
        result[entry.id] = {
          alignedCandidatePdb: entry.pdb,
          frameworkCaRmsd: 0,
          allCaRmsd: 0,
          cdrCaRmsd: 0,
          matchedFrameworkAtoms: 0,
          perCdrCaRmsd: [],
          perResidueCaShift: {},
        };
      } else {
        try {
          result[entry.id] = superposeCandidateOntoParental(
            effectiveReference.pdb,
            entry.pdb,
            cdrs
          );
        } catch {
          result[entry.id] = {
            alignedCandidatePdb: entry.pdb,
            frameworkCaRmsd: 0,
            allCaRmsd: 0,
            cdrCaRmsd: null,
            matchedFrameworkAtoms: 0,
            perCdrCaRmsd: [],
            perResidueCaShift: {},
          };
        }
      }
    }
    return result;
  }, [sceneEntries, effectiveReference, cdrs]);

  // Primary Kabsch readout (primary candidate vs reference, or first non-ref entry)
  const primaryKabsch: KabschResult | null = useMemo(() => {
    if (kabschById.primary) return kabschById.primary;
    if (effectiveReference && kabschById[effectiveReference.id]) {
      return kabschById[effectiveReference.id];
    }
    return null;
  }, [kabschById, effectiveReference]);

  // Lazy-load 3Dmol WebGL viewer on mount (and cleanly destroy WebGL resources on unmount)
  useEffect(() => {
    let mounted = true;
    import('3dmol')
      .then((mod) => {
        if (!mounted) return;
        const lib = (mod as any).default || mod;
        threeDmolRef.current = lib;
        if (containerRef.current && !viewerRef.current) {
          viewerRef.current = lib.createViewer(containerRef.current, {
            backgroundColor: '#F8FAFC',
            antialias: true,
          });
          setViewerReady(true);
        }
      })
      .catch((err) => {
        console.error('Failed to initialize 3Dmol:', err);
      });

    return () => {
      mounted = false;
      if (viewerRef.current) {
        try {
          viewerRef.current.spin(false);
          if (typeof viewerRef.current.destroy === 'function') {
            viewerRef.current.destroy();
          } else {
            viewerRef.current.clear();
          }
        } catch {
          // ignore
        }
        viewerRef.current = null;
      }
      modelsByIdRef.current = {};
      surfaceHandlesRef.current = [];
    };
  }, []);

  // Keep live spin state in a ref so Tier 1 model reloads always preserve active rotation
  const isSpinningRef = useRef<boolean>(isSpinning);
  useEffect(() => {
    isSpinningRef.current = isSpinning;
    const viewer = viewerRef.current;
    if (!viewer || !viewerReady) return;
    try {
      viewer.spin(isSpinning ? 'y' : false, 0.55);
    } catch {
      // ignore
    }
  }, [isSpinning, viewerReady]);

  // Keep latest interactive context in a ref so hover/click callbacks stay live without re-adding models
  const interactionCtxRef = useRef({
    sceneEntries,
    visualConfigs,
    cdrs,
    isVhh,
    darkCanvas,
    isSameAsParental,
    effectiveChainFilter,
  });
  interactionCtxRef.current = {
    sceneEntries,
    visualConfigs,
    cdrs,
    isVhh,
    darkCanvas,
    isSameAsParental,
    effectiveChainFilter,
  };

  // Helper: build surface colorfunc for an entry using current React state
  const buildSurfaceStyleSpec = useCallback(
    (entry: SceneStructureEntry, cfg: StructureVisualConfig) => ({
      opacity: surfaceOpacity,
      colorfunc: (atom: any) => {
        if (surfaceColorMode === 'hydrophobicity') {
          return getKyteDoolittleColor(atom?.resn);
        }
        if (surfaceColorMode === 'plddt') {
          return getPlddtColor(atom?.b);
        }
        const ch = atom?.chain || 'A';
        if (surfaceColorMode === 'cdr' && !entry.isLocalUpload) {
          const resi = Number(atom?.resi) || 0;
          const list = ch === 'B' ? cdrs.vl : cdrs.vh;
          const hit = list.find((c) => resi >= c.start && resi <= c.end);
          if (hit) {
            const tok = getCdrColorToken(ch === 'B' ? 'VL' : 'VH', hit.name);
            return customCdrColors[tok.key] || tok.hex;
          }
          return darkCanvas ? '#334155' : '#CBD5E1';
        }
        return cfg.chainColors[ch] || '#2563EB';
      },
    }),
    [surfaceOpacity, surfaceColorMode, cdrs, customCdrColors, darkCanvas]
  );

  // Latest surface style builder ref so async SES surface creation applies freshest opacity/color immediately
  const latestSurfaceStyleRef = useRef(buildSurfaceStyleSpec);
  latestSurfaceStyleRef.current = buildSurfaceStyleSpec;

  // Compact signature of which entries are visible (prevents unnecessary surface/annotation rebuilds on color tweaks)
  const visibleEntriesKey = useMemo(
    () =>
      sceneEntries
        .map((e, idx) => `${e.id}:${e.pdb ? (getEntryVisual(e, idx).visible ? 1 : 0) : 0}`)
        .join('|'),
    [sceneEntries, visualConfigs, darkCanvas, isSameAsParental]
  );

  // ==================== TIER 1: MODEL GEOMETRY LIFECYCLE (ONLY ON PDB / ALIGNMENT CHANGE) ====================
  useEffect(() => {
    const viewer = viewerRef.current;
    const $3Dmol = threeDmolRef.current;
    if (!viewer || !$3Dmol || !viewerReady) return;

    if (!effectiveReference?.pdb) {
      try {
        viewer.clear();
        viewer.removeAllSurfaces();
        viewer.removeAllLabels();
        if (typeof viewer.removeAllShapes === 'function') viewer.removeAllShapes();
        modelsByIdRef.current = {};
        surfaceHandlesRef.current = [];
        lastSceneSigRef.current = '';
        scheduleRender();
      } catch {
        // ignore
      }
      return;
    }

    try {
      const sceneSig = `${effectiveReference.id}::${sceneEntries
        .filter((e) => e.pdb)
        .map((e) => `${e.id}:${e.label}:${e.fileName || ''}:${e.pdb?.length || 0}`)
        .join('|')}`;
      const shouldZoomToFit = lastSceneSigRef.current !== sceneSig;
      let prevView: number[] | null = null;
      if (!shouldZoomToFit && typeof viewer.getView === 'function') {
        try {
          const v = viewer.getView();
          if (Array.isArray(v) && v.length > 0) prevView = v;
        } catch {
          prevView = null;
        }
      }

      viewer.clear();
      viewer.removeAllSurfaces();
      viewer.removeAllLabels();
      if (typeof viewer.removeAllShapes === 'function') viewer.removeAllShapes();
      surfaceHandlesRef.current = [];
      const nextModels: Record<string, any> = {};

      sceneEntries.forEach((entry) => {
        const alignedPdb = kabschById[entry.id]?.alignedCandidatePdb || entry.pdb;
        if (!alignedPdb) return;

        const model = viewer.addModel(alignedPdb, 'pdb');
        model.setStyle({}, {});
        nextModels[entry.id] = model;

        // Bind hover & click ONCE per loaded model; read latest visibility/chain/colors from ref
        if (typeof model.setHoverable === 'function') {
          model.setHoverable(
            {},
            true,
            (atom: any) => {
              if (!atom) return;
              const ctx = interactionCtxRef.current;
              const liveIdx = ctx.sceneEntries.findIndex((e) => e.id === entry.id);
              const liveEntry = liveIdx >= 0 ? ctx.sceneEntries[liveIdx] : entry;
              const override = ctx.visualConfigs[liveEntry.id] || {};
              if (override.visible === false) return;
              const ch = atom.chain || 'A';
              if (ctx.isVhh && !liveEntry.isLocalUpload && ch === 'B') return;
              if (ctx.effectiveChainFilter !== 'ALL' && ctx.effectiveChainFilter !== ch) return;

              const palIdx =
                liveEntry.kind === 'parental'
                  ? 0
                  : liveEntry.kind === 'primary'
                    ? 1
                    : Math.max(2, liveIdx);
              const fallbackColor = getDefaultChainColor(
                palIdx,
                ch,
                Math.max(0, liveEntry.chains.indexOf(ch)),
                liveEntry.kind,
                ctx.darkCanvas
              );
              const modelColor = override.chainColors?.[ch] || fallbackColor;

              setHoveredAtom({
                modelLabel: liveEntry.label,
                modelColor,
                chain: ch,
                resn: atom.resn || 'RES',
                resi: Number(atom.resi) || 0,
                atom: atom.atom || 'CA',
                bFactor: typeof atom.b === 'number' ? atom.b : undefined,
                region: liveEntry.isLocalUpload
                  ? `Chain ${ch}`
                  : classifyRegion(ch, Number(atom.resi) || 0, ctx.cdrs, ctx.isVhh),
              });
            },
            () => {
              setHoveredAtom(null);
            }
          );
        }

        if (typeof model.setClickable === 'function') {
          model.setClickable({}, true, (atom: any) => {
            if (!atom || typeof atom.x !== 'number') return;
            const ctx = interactionCtxRef.current;
            const liveIdx = ctx.sceneEntries.findIndex((e) => e.id === entry.id);
            const liveEntry = liveIdx >= 0 ? ctx.sceneEntries[liveIdx] : entry;
            const override = ctx.visualConfigs[liveEntry.id] || {};
            if (override.visible === false) return;
            const ch = atom.chain || 'A';
            if (ctx.isVhh && !liveEntry.isLocalUpload && ch === 'B') return;
            if (ctx.effectiveChainFilter !== 'ALL' && ctx.effectiveChainFilter !== ch) return;

            const resi = Number(atom.resi) || 0;
            const resn = atom.resn || 'RES';
            const atomName = atom.atom || 'CA';
            const region = liveEntry.isLocalUpload
              ? `Chain ${ch}`
              : classifyRegion(ch, resi, ctx.cdrs, ctx.isVhh);

            if (measureModeRef.current) {
              const anchor: AtomAnchor = {
                entryId: liveEntry.id,
                modelLabel: liveEntry.label,
                chain: ch,
                resn,
                resi,
                atom: atomName,
                region,
                x: atom.x,
                y: atom.y,
                z: atom.z,
              };
              const prev = pendingMeasureAtomRef.current;
              if (!prev) {
                pendingMeasureAtomRef.current = anchor;
                setPendingMeasureAtom(anchor);
              } else {
                const dx = anchor.x - prev.x;
                const dy = anchor.y - prev.y;
                const dz = anchor.z - prev.z;
                const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
                if (dist <= 0.001) {
                  toast.info('Please click a second, different atom to measure 3D distance.');
                } else {
                  pendingMeasureAtomRef.current = null;
                  setPendingMeasureAtom(null);
                  setMeasurements((list) => [
                    ...list,
                    {
                      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                      a: prev,
                      b: anchor,
                      distance: dist,
                    },
                  ]);
                }
              }
            } else {
              const pinId = `${liveEntry.id}:${ch}:${resi}`;
              setPinnedLabels((prev) => {
                if (prev.some((p) => p.id === pinId)) {
                  return prev.filter((p) => p.id !== pinId);
                }
                return [
                  ...prev,
                  {
                    id: pinId,
                    entryId: liveEntry.id,
                    modelLabel: liveEntry.label,
                    chain: ch,
                    resn,
                    resi,
                    region,
                    x: atom.x,
                    y: atom.y,
                    z: atom.z,
                  },
                ];
              });
            }
          });
        }
      });

      modelsByIdRef.current = nextModels;

      if (shouldZoomToFit || !prevView) {
        viewer.zoomTo();
        lastSceneSigRef.current = sceneSig;
        setActiveFocus('ALL');
      } else {
        try {
          viewer.setView(prevView);
        } catch {
          viewer.zoomTo();
        }
      }
      if (isSpinningRef.current) viewer.spin('y', 0.55);
      setModelsVersion((v) => v + 1);
    } catch (e) {
      console.error('3Dmol model load error:', e);
    }
  }, [viewerReady, sceneEntries, effectiveReference, kabschById, scheduleRender]);

  // ==================== TIER 2: MOLECULAR STYLE LAYER (INSTANT, ZERO PDB RE-PARSE) ====================
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !viewerReady || modelsVersion === 0) return;

    try {
      viewer.setBackgroundColor(darkCanvas ? '#0F172A' : '#F8FAFC');

      const toResiRange = (c: CdrInterval) => {
        const arr: number[] = [];
        for (let r = c.start; r <= c.end; r += 1) arr.push(r);
        return arr;
      };

      const chainAllowed = (ch: string, isLocalUpload?: boolean) => {
        if (isVhh && !isLocalUpload && ch === 'B') return false;
        if (effectiveChainFilter === 'ALL') return true;
        return effectiveChainFilter === ch;
      };

      const buildBackboneSpec = (
        color: string,
        opacity: number,
        thickness: number,
        styleMode: StructureStyle
      ) => {
        if (styleMode === 'line') {
          return { line: { color, linewidth: 2.0, opacity } };
        }
        if (styleMode === 'tube') {
          return { cartoon: { style: 'trace', color, opacity, thickness: thickness * 0.9 } };
        }
        return { cartoon: { color, opacity, thickness } };
      };

      const buildPlddtSpec = (opacity: number, thickness: number, styleMode: StructureStyle) => {
        if (styleMode === 'line') {
          return {
            line: {
              linewidth: 2.0,
              opacity,
              colorfunc: (atom: any) => getPlddtColor(atom?.b),
            },
          };
        }
        const spec: Record<string, any> = {
          opacity,
          thickness: styleMode === 'tube' ? thickness * 0.9 : thickness,
          colorfunc: (atom: any) => getPlddtColor(atom?.b),
        };
        if (styleMode === 'tube') spec.style = 'trace';
        return { cartoon: spec };
      };

      const modelsById = modelsByIdRef.current;
      const visibleEntries: Array<{
        entry: SceneStructureEntry;
        cfg: StructureVisualConfig;
        model: any;
      }> = [];

      sceneEntries.forEach((entry, idx) => {
        const model = modelsById[entry.id];
        if (!model) return;

        const cfg = getEntryVisual(entry, idx);
        model.setStyle({}, {});
        if (!cfg.visible) return;
        visibleEntries.push({ entry, cfg, model });

        const isPrimaryModel =
          entry.kind === 'primary' ||
          (entry.kind === 'parental' && isSameAsParental && sceneEntries.length === 1);
        const baseThick = isPrimaryModel ? 0.44 : 0.41;
        const entryColorMode: ColorScheme =
          entry.isLocalUpload && cfg.colorMode === 'cdr' ? 'chains' : cfg.colorMode;
        const frOpacity =
          dimFramework && !entry.isLocalUpload ? Math.min(0.22, cfg.opacity * 0.32) : cfg.opacity;

        entry.chains.forEach((ch) => {
          if (!chainAllowed(ch, entry.isLocalUpload)) return;
          const customChainHex = cfg.chainColors[ch] || '#2563EB';

          if (entryColorMode === 'plddt') {
            model.setStyle({ chain: ch }, buildPlddtSpec(frOpacity, baseThick, cfg.style));
          } else {
            model.setStyle(
              { chain: ch },
              buildBackboneSpec(customChainHex, frOpacity, baseThick, cfg.style)
            );
          }
        });

        // CDR loop highlight (active when colorMode === 'cdr' OR when dimFramework spotlight is ON)
        if (!entry.isLocalUpload && (entryColorMode === 'cdr' || dimFramework)) {
          const cdrOpacity = dimFramework
            ? Math.max(0.92, cfg.opacity)
            : isPrimaryModel
              ? cfg.opacity
              : Math.min(1, cfg.opacity + 0.14);
          const cdrThick = isPrimaryModel ? 0.58 : 0.52;

          const applyCdrLoops = (
            chainType: 'VH' | 'VL',
            chainId: 'A' | 'B',
            intervals: CdrInterval[]
          ) => {
            if (!chainAllowed(chainId, false)) return;
            intervals.forEach((c) => {
              const sel = { chain: chainId, resi: toResiRange(c) };
              if (entryColorMode === 'plddt') {
                model.setStyle(sel, buildPlddtSpec(cdrOpacity, cdrThick, cfg.style));
              } else {
                const cdrHex =
                  entryColorMode === 'cdr'
                    ? resolveCdrHex(chainType, c.name)
                    : cfg.chainColors[chainId] || '#2563EB';
                model.setStyle(sel, buildBackboneSpec(cdrHex, cdrOpacity, cdrThick, cfg.style));
              }
            });
          };

          applyCdrLoops('VH', 'A', cdrs.vh);
          applyCdrLoops('VL', 'B', cdrs.vl);
        }
      });

      const parentalModel = modelsById.parental;
      const primaryModel = modelsById.primary || parentalModel;
      const parentalEntry = sceneEntries.find((e) => e.id === 'parental');
      const primaryEntry = sceneEntries.find((e) => e.id === 'primary');
      const parentalCfg = parentalEntry ? getEntryVisual(parentalEntry, 0) : null;
      const primaryCfg = primaryEntry ? getEntryVisual(primaryEntry, 1) : null;

      // CDR Atomic Sidechains (Granular Per-Loop & Per-Structure)
      if (showCdrSidechains) {
        const baseStickRadius =
          cdrStickThickness === 'thin' ? 0.11 : cdrStickThickness === 'bold' ? 0.22 : 0.16;

        const applyCdrSticks = (
          chainType: 'VH' | 'VL',
          chainId: 'A' | 'B',
          intervals: CdrInterval[]
        ) => {
          if (!chainAllowed(chainId, false)) return;
          intervals.forEach((c) => {
            const tok = getCdrColorToken(chainType, c.name);
            if (!visibleCdrSticks[tok.key]) return;
            const cdrHex = resolveCdrHex(chainType, c.name);
            const sel: Record<string, any> = cdrStickSidechainOnly
              ? { chain: chainId, resi: toResiRange(c), not: { atom: ['N', 'C', 'O', 'OXT'] } }
              : { chain: chainId, resi: toResiRange(c) };

            visibleEntries.forEach(({ entry, cfg, model }) => {
              if (entry.isLocalUpload || !cfg.showCdrSticks) return;
              const isPrim = entry.kind === 'primary';
              const isPar = entry.kind === 'parental';
              const radius = isPrim ? baseStickRadius : Math.max(0.09, baseStickRadius * 0.85);
              const stickOpacity = isPar
                ? isSameAsParental
                  ? 1.0
                  : Math.max(0.85, cfg.opacity)
                : Math.max(0.88, cfg.opacity);

              const resolvedCarbonHex =
                cdrStickColorMode === 'cdr'
                  ? cdrHex
                  : cdrStickColorMode === 'structure'
                    ? cfg.chainColors[chainId] || (isPar ? '#EA580C' : '#2563EB')
                    : cdrStickColorMode === 'custom'
                      ? cfg.cdrStickColor
                      : darkCanvas
                        ? '#CBD5E1'
                        : '#475569';

              model.setStyle(
                sel,
                {
                  stick: {
                    radius,
                    opacity: stickOpacity,
                    colorfunc: (atom: any) => {
                      if (cdrStickColorMode === 'plddt') {
                        return getPlddtColor(atom?.b);
                      }
                      const e = (atom?.elem || 'C').toUpperCase();
                      if (cdrStickColorMode === 'cpk' || cdrStickCpkHetero) {
                        if (e === 'N') return '#2563EB';
                        if (e === 'O') return '#EF4444';
                        if (e === 'S') return '#EAB308';
                        if (e === 'H') return darkCanvas ? '#E2E8F0' : '#94A3B8';
                      }
                      return resolvedCarbonHex;
                    },
                  },
                },
                true
              );
            });
          });
        };
        applyCdrSticks('VH', 'A', cdrs.vh);
        applyCdrSticks('VL', 'B', cdrs.vl);
      }

      // Atomic Ball-and-Stick for Mutations & 0001 Parental Sidechains + Independent 4.5 Å Contact Pocket
      const showParentalMuts = Boolean(parentalModel && parentalCfg?.visible);
      const showPrimaryMuts = Boolean(!isSameAsParental && primaryModel && primaryCfg?.visible);

      if (displayedSites.length > 0 && (showAtomicMuts || showContacts)) {
        for (const mut of displayedSites) {
          if (!chainAllowed(mut.pdbChain, false)) continue;
          const sel = { chain: mut.pdbChain, resi: mut.pos };

          if (showAtomicMuts) {
            if (showParentalMuts && parentalModel && parentalCfg) {
              parentalModel.setStyle(
                sel,
                {
                  stick: {
                    radius: isSameAsParental ? 0.21 : 0.17,
                    opacity: isSameAsParental ? 1.0 : Math.max(0.85, parentalCfg.opacity),
                    colorfunc: (atom: any) => getParentalGhostAtomColor(atom?.elem),
                  },
                  sphere: {
                    scale: isSameAsParental ? 0.26 : 0.22,
                    opacity: isSameAsParental ? 1.0 : Math.max(0.85, parentalCfg.opacity),
                    colorfunc: (atom: any) => getParentalGhostAtomColor(atom?.elem),
                  },
                },
                true
              );
            }

            if (showPrimaryMuts && primaryModel) {
              primaryModel.setStyle(
                sel,
                {
                  stick: {
                    radius: 0.21,
                    colorfunc: (atom: any) => getCandidateAtomColor(atom?.elem),
                  },
                  sphere: {
                    scale: 0.26,
                    colorfunc: (atom: any) => getCandidateAtomColor(atom?.elem),
                  },
                },
                true
              );
            }
          }

          // 4.5 Å Contact Pocket works independently even if Mut Atoms is OFF
          if (showContacts) {
            const targetModel = showPrimaryMuts
              ? primaryModel
              : showParentalMuts
                ? parentalModel
                : null;
            if (targetModel) {
              targetModel.setStyle(
                { within: { distance: 4.5, sel }, not: sel },
                {
                  line: {
                    linewidth: 1.6,
                    colorfunc: (atom: any) => {
                      const e = (atom?.elem || 'C').toUpperCase();
                      if (e === 'N') return '#3B82F6';
                      if (e === 'O') return '#EF4444';
                      if (e === 'S') return '#EAB308';
                      return darkCanvas ? '#94A3B8' : '#64748B';
                    },
                  },
                },
                true
              );
            }
          }
        }
      }

      scheduleRender();
    } catch (e) {
      console.error('3Dmol style render error:', e);
    }
  }, [
    viewerReady,
    modelsVersion,
    sceneEntries,
    visualConfigs,
    cdrs,
    displayedSites,
    showAtomicMuts,
    showCdrSidechains,
    showContacts,
    dimFramework,
    cdrStickColorMode,
    cdrStickCpkHetero,
    cdrStickSidechainOnly,
    cdrStickThickness,
    visibleCdrSticks,
    customCdrColors,
    effectiveChainFilter,
    darkCanvas,
    isSameAsParental,
    isVhh,
    scheduleRender,
  ]);

  // ==================== TIER 3A: SURFACE MESH GEOMETRY (ONLY ON TOGGLE / SCOPE / VISIBILITY CHANGE) ====================
  useEffect(() => {
    const viewer = viewerRef.current;
    const $3Dmol = threeDmolRef.current;
    if (!viewer || !$3Dmol || !viewerReady || modelsVersion === 0) return;

    let cancelled = false;
    try {
      viewer.removeAllSurfaces();
      surfaceHandlesRef.current = [];

      if (!showSurface || !$3Dmol.SurfaceType) {
        scheduleRender();
        return;
      }

      const toResiRange = (c: CdrInterval) => {
        const arr: number[] = [];
        for (let r = c.start; r <= c.end; r += 1) arr.push(r);
        return arr;
      };
      const chainAllowed = (ch: string, isLocalUpload?: boolean) => {
        if (isVhh && !isLocalUpload && ch === 'B') return false;
        if (effectiveChainFilter === 'ALL') return true;
        return effectiveChainFilter === ch;
      };

      const modelsById = modelsByIdRef.current;
      const visibleEntries = sceneEntries
        .map((entry, idx) => ({ entry, cfg: getEntryVisual(entry, idx), model: modelsById[entry.id] }))
        .filter(({ cfg, model }) => cfg.visible && Boolean(model));

      const primaryEntry = sceneEntries.find((e) => e.id === 'primary');
      const surfTargets =
        surfaceScope === 'all'
          ? visibleEntries
          : visibleEntries.filter(({ entry }) =>
              primaryEntry ? entry.id === 'primary' : entry.id === effectiveReference?.id
            );

      const allCdrVhResi = cdrs.vh.flatMap(toResiRange);
      const allCdrVlResi = cdrs.vl.flatMap(toResiRange);

      surfTargets.forEach(({ entry, cfg, model }) => {
        const allowedChains = entry.chains.filter((ch) => chainAllowed(ch, entry.isLocalUpload));
        if (allowedChains.length === 0) return;

        const atomSel: Record<string, any> = { model, chain: allowedChains };
        if (surfaceScope === 'paratope' && !entry.isLocalUpload) {
          const paratopeOr: Array<Record<string, any>> = [];
          if (allowedChains.includes('A') && allCdrVhResi.length > 0) {
            paratopeOr.push({ chain: 'A', resi: allCdrVhResi });
          }
          if (allowedChains.includes('B') && allCdrVlResi.length > 0) {
            paratopeOr.push({ chain: 'B', resi: allCdrVlResi });
          }
          if (paratopeOr.length > 0) {
            atomSel.or = paratopeOr;
            delete atomSel.chain;
          }
        }

        const styleSpec = latestSurfaceStyleRef.current(entry, cfg);
        const surfPromise = viewer.addSurface($3Dmol.SurfaceType.SES, styleSpec, atomSel);
        const handle = {
          entryId: entry.id,
          isLocalUpload: entry.isLocalUpload,
          surfid: typeof surfPromise?.surfid === 'number' ? surfPromise.surfid : null,
          promise: surfPromise,
        };
        surfaceHandlesRef.current.push(handle);

        if (surfPromise && typeof surfPromise.then === 'function') {
          surfPromise.then((resolved: any) => {
            const sid =
              typeof resolved === 'number'
                ? resolved
                : typeof surfPromise.surfid === 'number'
                  ? surfPromise.surfid
                  : null;
            if (cancelled) {
              if (sid !== null && typeof viewer.removeSurface === 'function') {
                try {
                  viewer.removeSurface(sid);
                  scheduleRender();
                } catch {
                  // ignore
                }
              }
              return;
            }
            if (sid !== null) {
              handle.surfid = sid;
            }
            // Re-apply freshest opacity/color in case slider moved while SES was computing
            if (handle.surfid !== null && typeof viewer.setSurfaceMaterialStyle === 'function') {
              const liveIdx = interactionCtxRef.current.sceneEntries.findIndex(
                (e) => e.id === entry.id
              );
              if (liveIdx >= 0) {
                const liveEntry = interactionCtxRef.current.sceneEntries[liveIdx];
                const liveCfg = getEntryVisual(liveEntry, liveIdx);
                viewer.setSurfaceMaterialStyle(
                  handle.surfid,
                  latestSurfaceStyleRef.current(liveEntry, liveCfg)
                );
              }
            }
            scheduleRender();
          });
        }
      });

      scheduleRender();
    } catch (e) {
      console.error('3Dmol surface geometry error:', e);
    }

    return () => {
      cancelled = true;
    };
  }, [
    viewerReady,
    modelsVersion,
    showSurface,
    surfaceScope,
    effectiveChainFilter,
    visibleEntriesKey,
    cdrs,
    isVhh,
    effectiveReference?.id,
    scheduleRender,
  ]);

  // ==================== TIER 3B: SURFACE MATERIAL / OPACITY / COLOR (60FPS ZERO-RECOMPUTE!) ====================
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !viewerReady || !showSurface || surfaceHandlesRef.current.length === 0) return;
    if (typeof viewer.setSurfaceMaterialStyle !== 'function') return;

    try {
      let updated = false;
      surfaceHandlesRef.current.forEach((h) => {
        if (h.surfid === null) return;
        const idx = sceneEntries.findIndex((e) => e.id === h.entryId);
        if (idx < 0) return;
        const entry = sceneEntries[idx];
        const cfg = getEntryVisual(entry, idx);
        viewer.setSurfaceMaterialStyle(h.surfid, buildSurfaceStyleSpec(entry, cfg));
        updated = true;
      });
      if (updated) scheduleRender();
    } catch (e) {
      console.error('3Dmol surface material update error:', e);
    }
  }, [
    viewerReady,
    showSurface,
    surfaceOpacity,
    surfaceColorMode,
    customCdrColors,
    visualConfigs,
    darkCanvas,
    sceneEntries,
    buildSurfaceStyleSpec,
    scheduleRender,
  ]);

  // ==================== TIER 4: LABELS, PINS & 3D MEASUREMENTS (<2MS INSTANT) ====================
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !viewerReady || modelsVersion === 0) return;

    try {
      viewer.removeAllLabels();
      if (typeof viewer.removeAllShapes === 'function') viewer.removeAllShapes();

      const modelsById = modelsByIdRef.current;
      const entryById = new Map<string, SceneStructureEntry>();
      const visibleIdSet = new Set<string>();
      sceneEntries.forEach((entry, idx) => {
        entryById.set(entry.id, entry);
        if (entry.pdb && getEntryVisual(entry, idx).visible) visibleIdSet.add(entry.id);
      });

      const chainAllowed = (ch: string, isLocalUpload?: boolean) => {
        if (isVhh && !isLocalUpload && ch === 'B') return false;
        if (effectiveChainFilter === 'ALL') return true;
        return effectiveChainFilter === ch;
      };

      // Mutation / Difference Residue Labels (decoupled from Mut Atoms so Labels toggle ALWAYS works!)
      if (showLabels && displayedSites.length > 0) {
        const parentalModel = modelsById.parental;
        const primaryModel = modelsById.primary || parentalModel;
        const showParental = Boolean(parentalModel && visibleIdSet.has('parental'));
        const showPrimary = Boolean(!isSameAsParental && primaryModel && visibleIdSet.has('primary'));
        const labelModel = showPrimary ? primaryModel : showParental ? parentalModel : null;

        if (labelModel) {
          for (const mut of displayedSites) {
            if (!chainAllowed(mut.pdbChain, false)) continue;
            const atoms = labelModel.selectedAtoms({
              chain: mut.pdbChain,
              resi: mut.pos,
              atom: 'CA',
            });
            if (atoms && atoms.length > 0) {
              const a = atoms[0];
              const chainPrefix = isVhh ? 'VHH' : mut.chain;
              const parAA = mut.parentalAA || mut.mutAA;
              const displayLbl = isSameAsParental
                ? `${chainPrefix}:${parAA}${mut.pos} (0001)`
                : isHumanizedBaseline
                  ? `${chainPrefix}:${parAA}${mut.pos}→${mut.humAA}`
                  : `${chainPrefix}:${mut.label} [0001:${parAA}]`;

              viewer.addLabel(displayLbl, {
                position: { x: a.x, y: a.y, z: a.z },
                font: 'JetBrains Mono, monospace',
                fontSize: 10.5,
                fontColor: isSameAsParental
                  ? darkCanvas
                    ? '#FFEDD5'
                    : '#9A3412'
                  : darkCanvas
                    ? '#ECFDF5'
                    : '#064E3B',
                backgroundColor: isSameAsParental
                  ? darkCanvas
                    ? 'rgba(154, 52, 18, 0.90)'
                    : 'rgba(255, 247, 237, 0.96)'
                  : darkCanvas
                    ? 'rgba(6, 78, 59, 0.90)'
                    : 'rgba(236, 253, 245, 0.96)',
                borderColor: isSameAsParental ? '#EA580C' : '#059669',
                borderThickness: 1,
                backgroundOpacity: 0.95,
                inFront: true,
                showBackground: true,
              });
            }
          }
        }
      }

      // Pending first atom highlight for 3D Å measurement
      if (
        pendingMeasureAtom &&
        visibleIdSet.has(pendingMeasureAtom.entryId) &&
        chainAllowed(
          pendingMeasureAtom.chain,
          entryById.get(pendingMeasureAtom.entryId)?.isLocalUpload
        ) &&
        typeof viewer.addSphere === 'function'
      ) {
        viewer.addSphere({
          center: { x: pendingMeasureAtom.x, y: pendingMeasureAtom.y, z: pendingMeasureAtom.z },
          radius: 0.34,
          color: '#0284C7',
          opacity: 0.95,
        });
      }

      // Completed 3D Å Distance Measurements (only when both endpoint structures & chains are visible)
      measurements.forEach((m) => {
        if (!visibleIdSet.has(m.a.entryId) || !visibleIdSet.has(m.b.entryId)) return;
        if (
          !chainAllowed(m.a.chain, entryById.get(m.a.entryId)?.isLocalUpload) ||
          !chainAllowed(m.b.chain, entryById.get(m.b.entryId)?.isLocalUpload)
        ) {
          return;
        }
        if (typeof viewer.addCylinder === 'function') {
          viewer.addCylinder({
            start: { x: m.a.x, y: m.a.y, z: m.a.z },
            end: { x: m.b.x, y: m.b.y, z: m.b.z },
            radius: 0.065,
            dashed: true,
            dashLength: 0.24,
            gapLength: 0.14,
            color: '#0284C7',
            fromCap: 1,
            toCap: 1,
          });
        }
        if (typeof viewer.addSphere === 'function') {
          viewer.addSphere({ center: { x: m.a.x, y: m.a.y, z: m.a.z }, radius: 0.22, color: '#0284C7' });
          viewer.addSphere({ center: { x: m.b.x, y: m.b.y, z: m.b.z }, radius: 0.22, color: '#0284C7' });
        }
        viewer.addLabel(`${m.distance.toFixed(2)} Å`, {
          position: {
            x: (m.a.x + m.b.x) / 2,
            y: (m.a.y + m.b.y) / 2,
            z: (m.a.z + m.b.z) / 2,
          },
          font: 'JetBrains Mono, monospace',
          fontSize: 11,
          fontColor: '#FFFFFF',
          backgroundColor: 'rgba(2, 132, 199, 0.94)',
          borderColor: '#38BDF8',
          borderThickness: 1,
          backgroundOpacity: 0.95,
          inFront: true,
          showBackground: true,
        });
      });

      // Click-Pinned 3D Residue Labels (only for visible structures & allowed chains; preserves local upload chains)
      pinnedLabels.forEach((pin) => {
        if (!visibleIdSet.has(pin.entryId)) return;
        const pinEntry = entryById.get(pin.entryId);
        if (!chainAllowed(pin.chain, pinEntry?.isLocalUpload)) return;
        viewer.addLabel(`${pin.modelLabel} · ${pin.resn}${pin.resi} [${pin.region}]`, {
          position: { x: pin.x, y: pin.y, z: pin.z },
          font: 'JetBrains Mono, monospace',
          fontSize: 10.5,
          fontColor: darkCanvas ? '#F8FAFC' : '#0F172A',
          backgroundColor: darkCanvas ? 'rgba(30, 41, 59, 0.94)' : 'rgba(255, 255, 255, 0.96)',
          borderColor: '#2563EB',
          borderThickness: 1,
          backgroundOpacity: 0.96,
          inFront: true,
          showBackground: true,
        });
      });

      scheduleRender();
    } catch (e) {
      console.error('3Dmol annotation render error:', e);
    }
  }, [
    viewerReady,
    modelsVersion,
    sceneEntries,
    showLabels,
    displayedSites,
    pendingMeasureAtom,
    measurements,
    pinnedLabels,
    effectiveChainFilter,
    visibleEntriesKey,
    darkCanvas,
    isSameAsParental,
    isHumanizedBaseline,
    isVhh,
    scheduleRender,
  ]);

  // Handle container resize cleanly (including Expand/Shrink canvas transitions)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (viewerRef.current) {
        try {
          viewerRef.current.resize();
          scheduleRender();
        } catch {
          // ignore
        }
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [scheduleRender]);

  // Smart camera helpers (automatically unfilter hidden chains so clicked targets are ALWAYS visible!)
  const focusSite = (mut: BackMutationSite) => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    if (!isVhh && chainFilter !== 'ALL' && chainFilter !== mut.pdbChain) {
      setChainFilter('ALL');
    }
    const key = isVhh ? mut.fullLabel.replace(/^VH:/, 'VHH:') : mut.fullLabel;
    setActiveFocus(key);
    viewer.zoomTo({ chain: mut.pdbChain, resi: mut.pos }, 420, true);
    scheduleRender();
  };

  const focusCdrLoop = (chain: 'VH' | 'VL', cdr: CdrInterval) => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const targetChain = chain === 'VH' ? 'A' : 'B';
    if (!isVhh && chainFilter !== 'ALL' && chainFilter !== targetChain) {
      setChainFilter('ALL');
    }
    const resis: number[] = [];
    for (let r = cdr.start; r <= cdr.end; r += 1) resis.push(r);
    const token = getCdrColorToken(chain, cdr.name);
    const label = isVhh ? token.vhhShortLabel : token.shortLabel;
    setActiveFocus(label);
    viewer.zoomTo({ chain: targetChain, resi: resis }, 420, true);
    scheduleRender();
  };

  const focusParatope = () => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const vhResi = cdrs.vh.flatMap((c) => {
      const arr: number[] = [];
      for (let r = c.start; r <= c.end; r += 1) arr.push(r);
      return arr;
    });
    const vlResi = isVhh
      ? []
      : cdrs.vl.flatMap((c) => {
          const arr: number[] = [];
          for (let r = c.start; r <= c.end; r += 1) arr.push(r);
          return arr;
        });
    const orList: Array<Record<string, any>> = [];
    if (effectiveChainFilter !== 'B' && vhResi.length > 0) {
      orList.push({ chain: 'A', resi: vhResi });
    }
    if (!isVhh && effectiveChainFilter !== 'A' && vlResi.length > 0) {
      orList.push({ chain: 'B', resi: vlResi });
    }
    setActiveFocus('PARATOPE');
    if (orList.length > 0) {
      viewer.zoomTo({ or: orList }, 420, true);
    } else {
      viewer.zoomTo({}, 350);
    }
    scheduleRender();
  };

  const focusResidueAnchor = (chain: string, resi: number) => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    if (!isVhh && chainFilter !== 'ALL' && (chain === 'A' || chain === 'B') && chainFilter !== chain) {
      setChainFilter('ALL');
    }
    viewer.zoomTo({ chain, resi }, 400, true);
    scheduleRender();
  };

  const focusMeasurement = (m: MeasuredDistance) => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    if (
      !isVhh &&
      chainFilter !== 'ALL' &&
      ((m.a.chain === 'A' || m.a.chain === 'B') && chainFilter !== m.a.chain ||
        (m.b.chain === 'A' || m.b.chain === 'B') && chainFilter !== m.b.chain)
    ) {
      setChainFilter('ALL');
    }
    viewer.zoomTo(
      {
        or: [
          { chain: m.a.chain, resi: m.a.resi },
          { chain: m.b.chain, resi: m.b.resi },
        ],
      },
      400,
      true
    );
    scheduleRender();
  };

  const rotateQuarterTurn = () => {
    const viewer = viewerRef.current;
    if (!viewer || typeof viewer.rotate !== 'function') return;
    try {
      viewer.rotate(90, 'y', 280);
      scheduleRender();
    } catch {
      // ignore
    }
  };

  const resetCamera = () => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    setActiveFocus('ALL');
    viewer.zoomTo({}, 350);
    scheduleRender();
  };

  const exportSnapshot = () => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    try {
      const dataUri = viewer.pngURI();
      const a = document.createElement('a');
      a.href = dataUri;
      a.download = `${candidate?.CleanNo || 'antibody'}_af3_superposition.png`;
      a.click();
      toast.success('Exported 3D structural superposition PNG.');
    } catch {
      toast.error('PNG snapshot export failed.');
    }
  };

  const downloadAlignedEntryPdb = (entry: SceneStructureEntry) => {
    const pdbText = kabschById[entry.id]?.alignedCandidatePdb || entry.pdb;
    if (!pdbText) return;
    const blob = new Blob([pdbText], { type: 'chemical/x-pdb;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = entry.label.replace(/[^A-Za-z0-9._-]+/g, '_');
    const refTag = (effectiveReference?.label || 'ref').replace(/[^A-Za-z0-9._-]+/g, '_');
    a.href = url;
    a.download = `${safeName}_aligned_to_${refTag}.pdb`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success(`Downloaded aligned PDB: ${entry.label}`);
  };

  const downloadAlignedPdb = () => {
    const target = sceneEntries.find((e) => e.id === 'primary') || sceneEntries[0];
    if (target) downloadAlignedEntryPdb(target);
  };

  const handleLocalPdbFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onUploadLocalOverlayPdb) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      if (!text.includes('ATOM')) {
        toast.error('Selected file does not contain valid PDB ATOM records.');
        return;
      }
      onUploadLocalOverlayPdb(file.name, text);
    };
    reader.readAsText(file);
  };

  // Candidates available to add to overlay dropdown (excluding already present structures)
  const addableCandidates = useMemo(() => {
    const existingRowKeys = new Set<string>();
    sceneEntries.forEach((e) => {
      if (e.row) existingRowKeys.add(`${e.row.CleanNo || e.row.No}_${e.row.Name}`);
    });
    return allCandidates.filter((r) => {
      if (r.baselineType === 'Parental_Murine' && parentalPdb) return false;
      const k = `${r.CleanNo || r.No}_${r.Name}`;
      return !existingRowKeys.has(k);
    });
  }, [allCandidates, sceneEntries, parentalPdb]);

  const handleAddSelectedCandidate = () => {
    if (!selectedAddCandidateKey || !onToggleOverlayCandidate) return;
    const found = addableCandidates.find(
      (r) => `${r.CleanNo || r.No}_${r.Name}` === selectedAddCandidateKey
    );
    if (!found) return;
    onToggleOverlayCandidate(found);
    setSelectedAddCandidateKey('');
  };

  const cdrFocusButtons = useMemo(() => {
    const list: Array<{
      tokenKey: CdrColorToken['key'];
      chain: 'VH' | 'VL';
      interval: CdrInterval;
      label: string;
      hex: string;
      bgHex: string;
      textHex: string;
      borderHex: string;
    }> = [];
    cdrs.vh.forEach((interval) => {
      const tok = getCdrColorToken('VH', interval.name);
      list.push({
        tokenKey: tok.key,
        chain: 'VH',
        interval,
        label: isVhh ? tok.vhhShortLabel : tok.shortLabel,
        hex: customCdrColors[tok.key] || tok.hex,
        bgHex: tok.bgHex,
        textHex: tok.textHex,
        borderHex: customCdrColors[tok.key] || tok.borderHex,
      });
    });
    if (!isVhh) {
      cdrs.vl.forEach((interval) => {
        const tok = getCdrColorToken('VL', interval.name);
        list.push({
          tokenKey: tok.key,
          chain: 'VL',
          interval,
          label: tok.shortLabel,
          hex: customCdrColors[tok.key] || tok.hex,
          bgHex: tok.bgHex,
          textHex: tok.textHex,
          borderHex: customCdrColors[tok.key] || tok.borderHex,
        });
      });
    }
    return list;
  }, [cdrs, isVhh, customCdrColors]);

  const cdrMetricCards = useMemo(() => {
    if (!candidate) return [];
    const vhCards = [
      { chain: 'VH' as const, cdrName: 'CDR1', label: isVhh ? 'VHH-CDR1' : 'VH-CDR1', allAtom: candidate.AF3_VH_CDR1_RMSD, ca: candidate.AF3_VH_CDR1_CA_RMSD },
      { chain: 'VH' as const, cdrName: 'CDR2', label: isVhh ? 'VHH-CDR2' : 'VH-CDR2', allAtom: candidate.AF3_VH_CDR2_RMSD, ca: candidate.AF3_VH_CDR2_CA_RMSD },
      { chain: 'VH' as const, cdrName: 'CDR3', label: isVhh ? 'VHH-CDR3' : 'VH-CDR3', allAtom: candidate.AF3_VH_CDR3_RMSD, ca: candidate.AF3_VH_CDR3_CA_RMSD },
    ];
    if (isVhh) return vhCards;
    return [
      ...vhCards,
      { chain: 'VL' as const, cdrName: 'CDR1', label: 'VL-CDR1', allAtom: candidate.AF3_VL_CDR1_RMSD, ca: candidate.AF3_VL_CDR1_CA_RMSD },
      { chain: 'VL' as const, cdrName: 'CDR2', label: 'VL-CDR2', allAtom: candidate.AF3_VL_CDR2_RMSD, ca: candidate.AF3_VL_CDR2_CA_RMSD },
      { chain: 'VL' as const, cdrName: 'CDR3', label: 'VL-CDR3', allAtom: candidate.AF3_VL_CDR3_RMSD, ca: candidate.AF3_VL_CDR3_CA_RMSD },
    ];
  }, [candidate, isVhh]);

  const visibleCount = sceneEntries.filter((e, idx) => e.pdb && getEntryVisual(e, idx).visible).length;

  return (
    <div className="space-y-4">
      {/* Top 3D Control & Scientific Toolbar */}
      <div className="tech-card rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[15px] font-bold text-slate-950">
                3D Structural Superposition (Aligned to {effectiveReference?.label || '0001 Parental'})
              </h3>
              <InfoTooltip
                title="多结构 3D 叠合与科研可视化工作室"
                meaning="支持任意两个或多个抗体结构同时加载，以选定参考结构（默认 0001 Parental，可点击 Set Ref 切换为任意结构）的骨架区 (FR) Cα 为基准进行 Kabsch 刚体叠合。"
                method="• 场景预设：一键切换 Standard / CDR-H3 Rotamers / AF3 QA / Hydrophobic 四种科研检视场景。\n• 独立着色：每个结构均支持独立切换 CDR / Chain / pLDDT 模式与 Ribbon / Tube / Line 样式，互不干扰；开启 Dim FR 可虚化骨架区聚焦 CDR 环。\n• CDR Sticks & 色板：支持逐环（CDR-H1~L3）开关与配色自定义、Sidechain 纯侧链模式及逐结构自定义 Sticks 颜色。\n• 分子表面 & 测距：支持 Paratope/全结构疏水性表面 (Kyte-Doolittle) 检视；开启 Measure Å 可跨结构点击任意两原子测量 3D 空间距离；常规模式下单击任意原子可固定/取消 3D 残基标签。"
                recommended="对比母本与候选体 CDR-H3 侧链取向时，推荐直接点击 CDR-H3 Rotamers 预设；排查疏水聚集斑块时点击 Hydrophobic 预设；测量构象偏移时开启 Measure Å 跨结构点选对应原子。"
              />
              <span className="text-xs font-mono text-slate-500">
                {sourceStage === 'stage3_af3_final_pdb' ? 'AF3 Final PDB' : sourceStage || 'PDB'} ·{' '}
                {isVhh ? 'VHH (Chain A)' : 'VHVL (Chain A+B)'} · {visibleCount}/{sceneEntries.length} visible
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <p className="text-xs font-mono text-slate-600 truncate max-w-xl">
                {candidate ? `#${shortNo} · ${candidate.Name}` : 'Select a candidate to inspect AlphaFold3 3D structure'}
              </p>
              {/* Quick Scientific Scene Presets */}
              <div className="inline-flex flex-wrap items-center gap-1 text-[11px]">
                <span className="inline-flex items-center gap-1 text-slate-500 font-semibold mr-0.5">
                  <Sparkles className="w-3 h-3 text-blue-600" />
                  Presets:
                </span>
                {(
                  [
                    {
                      id: 'standard',
                      label: 'Standard',
                      tip: '标准 CDR 叠合视图（母本半透明参考 + 候选 CDR 高亮 + 突变原子）',
                    },
                    {
                      id: 'rotamers',
                      label: 'CDR-H3 Rotamers',
                      tip: '聚焦 CDR-H3 侧链构象对比（虚化骨架 FR + 仅展开 CDR-H3 纯侧链棍棒，按结构着色）',
                    },
                    {
                      id: 'af3qa',
                      label: 'AF3 QA',
                      tip: 'AlphaFold3 置信度质检（候选体按 pLDDT 着色 + 母本半透明管状参考）',
                    },
                    {
                      id: 'hydrophobic',
                      label: 'Hydrophobic',
                      tip: 'Paratope 疏水性分子表面（Kyte-Doolittle + 芳香族斑块开发性评估）',
                    },
                  ] as const
                ).map((p) => {
                  const isAct = activePreset === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyScenePreset(p.id)}
                      title={p.tip}
                      className={`px-2 py-0.5 rounded-md border font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                        isAct
                          ? 'bg-blue-600 border-blue-600 text-white shadow-2xs'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-blue-50 hover:border-blue-300 hover:text-blue-800'
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Primary Camera & Export Actions */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setIsSpinning((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border cursor-pointer transition-colors whitespace-nowrap ${
                isSpinning
                  ? 'bg-blue-600 border-blue-600 text-white'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
              title="Toggle 360° turntable rotation"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSpinning ? 'animate-spin' : ''}`} />
              Spin
            </button>

            <button
              type="button"
              onClick={() => setDarkCanvas((v) => !v)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              title="Switch light / dark viewport background"
            >
              {darkCanvas ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              {darkCanvas ? 'Light' : 'Dark'}
            </button>

            <button
              type="button"
              onClick={resetCamera}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              title="Reset camera zoom to full domain"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset
            </button>

            <button
              type="button"
              onClick={downloadAlignedPdb}
              disabled={!primaryKabsch?.alignedCandidatePdb}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer disabled:opacity-40 whitespace-nowrap"
              title="Download Kabsch-aligned primary candidate PDB file"
            >
              <Download className="w-3.5 h-3.5" />
              Aligned PDB
            </button>

            <button
              type="button"
              onClick={exportSnapshot}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-blue-300 bg-blue-50 text-blue-800 hover:bg-blue-100 cursor-pointer whitespace-nowrap"
              title="Export current 3D view as PNG image"
            >
              <Camera className="w-3.5 h-3.5" />
              PNG
            </button>
          </div>
        </div>

        {/* Row 2: Molecular Layer, Coloring Scheme & Chain Controls */}
        <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowOverlayManager((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded-lg border cursor-pointer whitespace-nowrap ${
                showOverlayManager
                  ? 'bg-blue-50 border-blue-300 text-blue-900'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
              title="Expand or collapse multi-structure overlay & per-chain color manager"
            >
              <Layers className="w-3.5 h-3.5" />
              Structures ({sceneEntries.length})
            </button>

            <button
              type="button"
              onClick={() => {
                setActivePreset(null);
                setShowAtomicMuts((v) => !v);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg border cursor-pointer whitespace-nowrap ${
                showAtomicMuts
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
              }`}
              title="Toggle heavy-atom CPK Ball-and-Stick sidechains for mutations & 0001 reference residues"
            >
              <Atom className="w-3.5 h-3.5" />
              Mut Atoms
            </button>

            <button
              type="button"
              onClick={() => {
                setActivePreset(null);
                const next = !showCdrSidechains;
                setShowCdrSidechains(next);
                if (next) setShowCdrPaletteBar(false);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg border cursor-pointer whitespace-nowrap ${
                showCdrSidechains
                  ? 'bg-rose-50 border-rose-300 text-rose-900'
                  : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
              }`}
              title="Toggle CDR1–3 heavy-atom sidechain sticks & open CDR Sticks color studio"
            >
              <Palette className="w-3.5 h-3.5" />
              CDR Sticks
            </button>

            {!showCdrSidechains && (
              <button
                type="button"
                onClick={() => setShowCdrPaletteBar((v) => !v)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg border cursor-pointer whitespace-nowrap ${
                  showCdrPaletteBar
                    ? 'bg-pink-50 border-pink-300 text-pink-900'
                    : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
                }`}
                title="Customize CDR1–3 loop colors for CDR Ribbon & CDR Sticks even when Sticks are OFF"
              >
                <Palette className="w-3.5 h-3.5" />
                CDR Palette
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setActivePreset(null);
                setDimFramework((v) => !v);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg border cursor-pointer whitespace-nowrap ${
                dimFramework
                  ? 'bg-indigo-50 border-indigo-300 text-indigo-900'
                  : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
              }`}
              title="Fade framework (FR) cartoons to ~22% opacity so CDR loops and sidechain sticks stand out clearly"
            >
              <EyeOff className="w-3.5 h-3.5" />
              Dim FR
            </button>

            <button
              type="button"
              onClick={() => {
                setActivePreset(null);
                setShowSurface((v) => !v);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg border cursor-pointer whitespace-nowrap ${
                showSurface
                  ? 'bg-cyan-50 border-cyan-300 text-cyan-900'
                  : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
              }`}
              title="Toggle translucent molecular surface (Hydrophobicity, CDR, Structure, or AF3 pLDDT)"
            >
              <Droplets className="w-3.5 h-3.5" />
              Surface
            </button>

            <button
              type="button"
              onClick={() => {
                setActivePreset(null);
                setShowContacts((v) => !v);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg border cursor-pointer whitespace-nowrap ${
                showContacts
                  ? 'bg-violet-50 border-violet-300 text-violet-900'
                  : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
              }`}
              title="Show neighboring framework/CDR contact residues within 4.5 Å of mutation sites"
            >
              <Focus className="w-3.5 h-3.5" />
              4.5 Å Pocket
            </button>

            <button
              type="button"
              onClick={() => {
                setActivePreset(null);
                setShowLabels((v) => !v);
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg border cursor-pointer whitespace-nowrap ${
                showLabels
                  ? 'bg-blue-50 border-blue-300 text-blue-900'
                  : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
              }`}
              title="Toggle mutation/difference residue labels independently"
            >
              <Tag className="w-3.5 h-3.5" />
              Labels
            </button>

            <button
              type="button"
              onClick={() => setMeasureMode((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-lg border cursor-pointer whitespace-nowrap ${
                measureMode
                  ? 'bg-amber-50 border-amber-400 text-amber-950'
                  : 'bg-white border-slate-300 text-slate-600 hover:bg-slate-50'
              }`}
              title="Interactive 3D Distance Tool: click any two atoms across structures to measure distance in Å"
            >
              <Ruler className="w-3.5 h-3.5" />
              Measure Å{measurements.length > 0 ? ` (${measurements.length})` : ''}
            </button>
          </div>

          {/* Right: Coloring Scheme (Per-Structure or All) & Chain Isolator */}
          <div className="flex flex-wrap items-center gap-2">
            {sceneEntries.length > 1 && (
              <div className="inline-flex items-center gap-1 bg-slate-100 rounded-lg border border-slate-200 px-1.5 py-0.5 text-[11px]">
                <span className="text-slate-500 font-semibold whitespace-nowrap">Apply:</span>
                <select
                  value={effectiveColorScopeId}
                  onChange={(e) => setColorScopeId(e.target.value)}
                  className="bg-transparent text-slate-900 font-mono font-semibold focus:outline-none cursor-pointer max-w-[130px]"
                  title="选择着色模式的作用对象：默认仅作用于单个结构（互不干扰），也可切换为 All Structures 同步着色"
                >
                  {sceneEntries.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.label}
                    </option>
                  ))}
                  <option value="ALL">All Structures ({sceneEntries.length})</option>
                </select>
              </div>
            )}

            <div className="inline-flex p-0.5 bg-slate-100 rounded-lg border border-slate-200 text-[11px]">
              {(
                [
                  {
                    id: 'cdr',
                    label: 'CDR Colors',
                    tip: '骨架区使用链配色，CDR1–3 抗原结合环按独立 CDR 色板高亮显示',
                  },
                  {
                    id: 'chains',
                    label: 'Chain Colors',
                    tip: '整条链（含骨架区与 CDR 环）统一按自定义链颜色渲染，适合多结构叠合区分',
                  },
                  {
                    id: 'plddt',
                    label: 'AF3 pLDDT',
                    tip: '按 AlphaFold3 残基置信度 (B-factor pLDDT 0–100) 色阶着色',
                  },
                ] as const
              ).map((m) => {
                const isActive = activeScopeColorScheme === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => applyColorSchemeToScope(m.id)}
                    title={
                      effectiveColorScopeId === 'ALL'
                        ? `${m.tip}（作用于全部结构）`
                        : `${m.tip}（仅作用于 ${sceneEntries.find((e) => e.id === effectiveColorScopeId)?.label || '当前结构'}）`
                    }
                    className={`px-2.5 py-1 font-semibold rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                      isActive
                        ? 'bg-white text-blue-700 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-950'
                    }`}
                  >
                    {m.label}
                  </button>
                );
              })}
              {activeScopeColorScheme === 'mixed' && (
                <span
                  className="px-1.5 py-1 text-[10px] font-mono font-semibold text-amber-700"
                  title="当前场景中不同结构各自使用了不同的着色模式；点击左侧任一按钮可统一切换全部结构"
                >
                  Mixed
                </span>
              )}
            </div>

            {!isVhh && (
              <div className="inline-flex p-0.5 bg-slate-100 rounded-lg border border-slate-200 text-[11px]">
                {(
                  [
                    { id: 'ALL', label: 'VH+VL' },
                    { id: 'A', label: 'VH' },
                    { id: 'B', label: 'VL' },
                  ] as const
                ).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setChainFilter(c.id)}
                    className={`px-2 py-1 font-semibold rounded-md cursor-pointer whitespace-nowrap ${
                      chainFilter === c.id
                        ? 'bg-white text-blue-700 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-950'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Row 2.5A: CDR Ribbon & Sticks Color, Loop Filter & Style Studio */}
        {(showCdrSidechains || showCdrPaletteBar) && (
          <div className="pt-2.5 border-t border-rose-200/70 bg-rose-50/40 -mx-4 px-4 pb-2.5 space-y-2">
            {showCdrSidechains ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-rose-900">
                    <Palette className="w-3.5 h-3.5 text-rose-600" />
                    CDR Sticks Studio
                  </span>
                  <InfoTooltip
                    title="CDR 侧链棍棒 (CDR Sticks) 与逐环精细控制"
                    meaning="专门控制 CDR1–3 侧链棍棒的着色策略、逐环开关、骨架原子过滤及粗细，与主链飘带着色完全解耦。"
                    method="• By CDR Loop：按各 CDR 子环配色（下方色块可点击自定义单个 CDR 环颜色，同时同步至 CDR Ribbon）。\n• By Structure：跟随各自结构的链颜色，最适合双/多结构叠合时对比侧链构象偏移。\n• CPK Element / AF3 pLDDT：按标准化学元素色或 AlphaFold3 原子置信度着色。\n• Custom：为场景中每一个抗体结构单独指定高对比 CDR 侧链颜色。\n• Sidechain / All Atoms：Sidechain 自动隐藏主链 N/C/O 肽键原子，突出侧链构象；All Atoms 完整展示主链+侧链。\n• 逐环开关：点击下方各 CDR 环的眼睛图标可单独显示/隐藏特定 CDR 环的侧链（例如仅看 CDR-H3）。"
                    recommended="检视 CDR-H3 构象微调时，推荐选择 CDR-H3 快捷筛选 + By Structure 或 Custom 模式 + Sidechain 纯侧链模式，并配合 Dim FR 虚化骨架。"
                  />

                  {/* 5 CDR Stick Coloring Modes */}
                  <div className="inline-flex p-0.5 bg-white rounded-lg border border-rose-200 text-[11px]">
                    {(
                      [
                        { id: 'cdr', label: 'By CDR Loop' },
                        { id: 'structure', label: 'By Structure' },
                        { id: 'cpk', label: 'CPK Element' },
                        { id: 'plddt', label: 'AF3 pLDDT' },
                        { id: 'custom', label: 'Custom' },
                      ] as const
                    ).map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        onClick={() => {
                          setActivePreset(null);
                          setCdrStickColorMode(mode.id);
                        }}
                        className={`px-2 py-0.5 font-semibold rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                          cdrStickColorMode === mode.id
                            ? 'bg-rose-600 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-950'
                        }`}
                      >
                        {mode.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {(cdrStickColorMode === 'cdr' ||
                    cdrStickColorMode === 'structure' ||
                    cdrStickColorMode === 'custom') && (
                    <button
                      type="button"
                      onClick={() => setCdrStickCpkHetero((v) => !v)}
                      className={`px-2 py-0.5 text-[11px] font-mono font-semibold rounded-md border cursor-pointer transition-colors whitespace-nowrap ${
                        cdrStickCpkHetero
                          ? 'bg-blue-50 border-blue-300 text-blue-800'
                          : 'bg-white border-slate-300 text-slate-600 hover:text-slate-900'
                      }`}
                      title="开启：C 用主题色，N/O/S 保持蓝/红/黄标准 CPK 杂原子色；关闭：整根侧链呈纯单色"
                    >
                      N/O/S CPK: {cdrStickCpkHetero ? 'ON' : 'OFF'}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setCdrStickSidechainOnly((v) => !v)}
                    className={`px-2 py-0.5 text-[11px] font-mono font-semibold rounded-md border cursor-pointer transition-colors whitespace-nowrap ${
                      cdrStickSidechainOnly
                        ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                        : 'bg-white border-slate-300 text-slate-600 hover:text-slate-900'
                    }`}
                    title="Sidechain: 仅显示 Cα+侧链重原子（隐藏主链 N/C/O，画面更干净）；All Atoms: 显示全部主链与侧链原子"
                  >
                    {cdrStickSidechainOnly ? 'Sidechain' : 'All Atoms'}
                  </button>

                  <div className="inline-flex p-0.5 bg-white rounded-md border border-slate-200 text-[10px] font-mono">
                    {(
                      [
                        { id: 'thin', label: 'Thin' },
                        { id: 'medium', label: 'Med' },
                        { id: 'bold', label: 'Bold' },
                      ] as const
                    ).map((th) => (
                      <button
                        key={th.id}
                        type="button"
                        onClick={() => setCdrStickThickness(th.id)}
                        className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer ${
                          cdrStickThickness === th.id
                            ? 'bg-slate-800 text-white'
                            : 'text-slate-600 hover:text-slate-950'
                        }`}
                        title={`CDR stick thickness: ${th.label}`}
                      >
                        {th.label}
                      </button>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={resetCdrStickStyle}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                    title="Reset CDR sticks color, loop filters, and thickness to defaults"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex flex-wrap items-center gap-1.5 text-xs font-bold text-rose-900">
                  <Palette className="w-3.5 h-3.5 text-rose-600" />
                  CDR Loop Color Palette
                  <span className="text-[11px] font-normal text-slate-600">
                    (Click any swatch to customize CDR Ribbon &amp; CDR Sticks colors)
                  </span>
                </span>
                <div className="flex items-center gap-1.5">
                  {!sceneEntries.some(
                    (e, idx) => !e.isLocalUpload && getEntryVisual(e, idx).visible && getEntryVisual(e, idx).colorMode === 'cdr'
                  ) && (
                    <button
                      type="button"
                      onClick={() => applyColorSchemeToScope('cdr')}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md border border-rose-300 bg-rose-600 text-white hover:bg-rose-700 cursor-pointer whitespace-nowrap"
                      title="Switch active structure to CDR Colors so custom CDR loop colors are visible on the ribbon"
                    >
                      Apply CDR Colors
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setCustomCdrColors({})}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset Palette
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCdrPaletteBar(false)}
                    className="p-1 rounded-md border border-slate-200 bg-white text-slate-500 hover:text-slate-800 cursor-pointer"
                    title="Close CDR Palette"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              </div>
            )}

            {/* Per-CDR Loop Visibility Toggles & Custom Color Swatches */}
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
              {showCdrSidechains && (
                <div className="inline-flex items-center gap-1 mr-1">
                  <span className="text-slate-600 font-sans font-semibold">Loops:</span>
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'h3', label: 'CDR-H3' },
                      { id: 'vh', label: isVhh ? 'VHH' : 'VH' },
                      ...(!isVhh ? ([{ id: 'vl', label: 'VL' }] as const) : []),
                    ] as const
                  ).map((flt) => (
                    <button
                      key={flt.id}
                      type="button"
                      onClick={() => applyCdrStickPresetFilter(flt.id)}
                      className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-700 hover:border-rose-400 hover:text-rose-800 font-semibold cursor-pointer"
                    >
                      {flt.label}
                    </button>
                  ))}
                </div>
              )}

              {cdrFocusButtons.map((b) => {
                const isLoopStickOn = visibleCdrSticks[b.tokenKey] !== false;
                return (
                  <div
                    key={b.tokenKey}
                    className={`inline-flex items-center rounded-md border bg-white transition-colors ${
                      showCdrSidechains && !isLoopStickOn
                        ? 'border-slate-200 opacity-55'
                        : 'border-slate-300/90 hover:border-slate-400'
                    }`}
                  >
                    {showCdrSidechains && (
                      <button
                        type="button"
                        onClick={() => {
                          setActivePreset(null);
                          setVisibleCdrSticks((prev) => ({
                            ...prev,
                            [b.tokenKey]: !(prev[b.tokenKey] !== false),
                          }));
                        }}
                        className={`px-1.5 py-0.5 border-r border-slate-200 cursor-pointer transition-colors ${
                          isLoopStickOn
                            ? 'text-rose-700 hover:bg-rose-50'
                            : 'text-slate-400 hover:text-slate-700'
                        }`}
                        title={
                          isLoopStickOn
                            ? `Hide ${b.label} sidechain sticks`
                            : `Show ${b.label} sidechain sticks`
                        }
                      >
                        {isLoopStickOn ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                      </button>
                    )}
                    <label
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 cursor-pointer"
                      title={`Customize ${b.label} color (${b.hex}) for both CDR Ribbon & CDR Sticks`}
                    >
                      <span
                        className="w-3 h-3 rounded-xs border border-black/15 inline-block shrink-0"
                        style={{ backgroundColor: b.hex }}
                      />
                      <span className="font-semibold text-slate-800">{b.label}</span>
                      <input
                        type="color"
                        value={b.hex}
                        onChange={(e) => {
                          setActivePreset(null);
                          setCustomCdrColors((prev) => ({
                            ...prev,
                            [b.tokenKey]: e.target.value,
                          }));
                        }}
                        className="sr-only"
                      />
                    </label>
                  </div>
                );
              })}
            </div>

            {/* Per-Structure Custom CDR Stick Color Pickers & Contextual Legends */}
            {showCdrSidechains && cdrStickColorMode === 'custom' && (
              <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-rose-200/50 text-[11px] font-mono">
                <span className="text-slate-600 font-sans font-semibold">Per-Structure Stick Colors:</span>
                {sceneEntries
                  .map((entry, fullIdx) => ({ entry, fullIdx }))
                  .filter(({ entry }) => !entry.isLocalUpload)
                  .map(({ entry, fullIdx }) => {
                    const cfg = getEntryVisual(entry, fullIdx);
                    const quickSwatches =
                      entry.kind === 'parental'
                        ? ['#EA580C', '#D97706', '#94A3B8', '#E11D48']
                        : ['#059669', '#2563EB', '#0891B2', '#9333EA'];
                    return (
                      <div
                        key={entry.id}
                        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-white border border-slate-200"
                      >
                        <span
                          className="text-slate-700 font-sans font-semibold max-w-[120px] truncate"
                          title={entry.label}
                        >
                          {entry.label}:
                        </span>
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <span
                            className="w-3.5 h-3.5 rounded-xs border border-black/15 inline-block"
                            style={{ backgroundColor: cfg.cdrStickColor }}
                          />
                          <input
                            type="color"
                            value={cfg.cdrStickColor}
                            onChange={(e) =>
                              updateEntryVisual(entry.id, { cdrStickColor: e.target.value })
                            }
                            className="sr-only"
                          />
                          <span className="text-slate-800 uppercase text-[10px]">
                            {cfg.cdrStickColor}
                          </span>
                        </label>
                        <div className="inline-flex items-center gap-0.5 ml-0.5">
                          {quickSwatches.map((sw) => (
                            <button
                              key={sw}
                              type="button"
                              onClick={() => updateEntryVisual(entry.id, { cdrStickColor: sw })}
                              className={`w-3 h-3 rounded-xs border cursor-pointer ${
                                cfg.cdrStickColor.toLowerCase() === sw.toLowerCase()
                                  ? 'ring-1 ring-slate-900 border-white'
                                  : 'border-black/15'
                              }`}
                              style={{ backgroundColor: sw }}
                              title={sw}
                            />
                          ))}
                        </div>
                      </div>
                    );
                  })}
              </div>
            )}

            {showCdrSidechains &&
              (cdrStickColorMode === 'structure' ||
                cdrStickColorMode === 'cpk' ||
                cdrStickColorMode === 'plddt') && (
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                  {cdrStickColorMode === 'structure' && (
                    <span className="text-slate-600 font-sans">
                      CDR 侧链将严格跟随各结构的链配色（可在下方结构列表中修改每条链颜色或独立开关单个结构的 Sticks）。
                    </span>
                  )}

                  {cdrStickColorMode === 'cpk' && (
                    <span className="inline-flex items-center gap-2 text-slate-700">
                      <span className="font-sans font-semibold text-slate-600">Standard CPK:</span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-full bg-slate-600 inline-block" />C
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-full bg-blue-600 inline-block" />N
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-full bg-red-500 inline-block" />O
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-full bg-yellow-500 inline-block" />S
                      </span>
                    </span>
                  )}

                  {cdrStickColorMode === 'plddt' && (
                    <span className="inline-flex items-center gap-2 text-slate-700">
                      <span className="font-sans font-semibold text-slate-600">Sidechain AF3 pLDDT:</span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-xs bg-[#0053D6] inline-block" />≥90
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-xs bg-[#0EA5E9] inline-block" />70–90
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-xs bg-[#F59E0B] inline-block" />50–70
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2.5 h-2.5 rounded-xs bg-[#EA580C] inline-block" />&lt;50
                      </span>
                    </span>
                  )}
                </div>
              )}
          </div>
        )}

        {/* Row 2.5B: Molecular Surface Studio Strip */}
        {showSurface && (
          <div className="pt-2.5 border-t border-cyan-200/70 bg-cyan-50/40 -mx-4 px-4 pb-2.5 flex flex-wrap items-center justify-between gap-2.5 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-cyan-950">
                <Droplets className="w-3.5 h-3.5 text-cyan-600" />
                Molecular Surface (SES)
              </span>
              <InfoTooltip
                title="溶剂可及分子表面 (Solvent Excluded Surface)"
                meaning="为抗原结合区 (Paratope) 或整个抗体可变区渲染半透明分子表面，用于评估表面疏水斑块（聚集/黏度风险）、形状互补与置信度分布。"
                method="• Hydrophobicity：采用 Kyte-Doolittle 疏水指数 + Trp/Tyr 芳香族暴露斑块色阶（暖橙红=强疏水聚集风险，浅灰=中性，青蓝=亲水极性）。\n• Scope：Paratope 仅渲染主候选体 CDR1–3 表面（响应最快且视野清晰）；Primary 渲染主候选全结构；All 为所有可见结构渲染表面。"
              />
              <div className="inline-flex p-0.5 bg-white rounded-lg border border-cyan-200">
                {(
                  [
                    { id: 'hydrophobicity', label: 'Hydrophobicity' },
                    { id: 'cdr', label: 'By CDR' },
                    { id: 'structure', label: 'By Structure' },
                    { id: 'plddt', label: 'AF3 pLDDT' },
                  ] as const
                ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setActivePreset(null);
                        setSurfaceColorMode(m.id);
                      }}
                      className={`px-2 py-0.5 font-semibold rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                        surfaceColorMode === m.id
                          ? 'bg-cyan-600 text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-950'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>

                <div className="inline-flex items-center gap-1">
                  <span className="text-slate-600 font-semibold">Scope:</span>
                  <div className="inline-flex p-0.5 bg-white rounded-lg border border-cyan-200">
                    {(
                      [
                        { id: 'paratope', label: 'Paratope (CDRs)' },
                        { id: 'primary', label: 'Primary Full' },
                        { id: 'all', label: 'All Visible' },
                      ] as const
                    ).map((sc) => (
                      <button
                        key={sc.id}
                        type="button"
                        onClick={() => {
                          setActivePreset(null);
                          setSurfaceScope(sc.id);
                        }}
                      className={`px-2 py-0.5 font-semibold rounded-md cursor-pointer whitespace-nowrap transition-colors ${
                        surfaceScope === sc.id
                          ? 'bg-slate-800 text-white'
                          : 'text-slate-600 hover:text-slate-950'
                      }`}
                    >
                      {sc.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 font-mono">
              {surfaceColorMode === 'hydrophobicity' && (
                <span className="inline-flex items-center gap-1.5 text-slate-700">
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#DC2626] inline-block" />Hydrophobic
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#F59E0B] inline-block" />Aromatic
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#E2E8F0] border border-slate-300 inline-block" />Neutral
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#0284C7] inline-block" />Hydrophilic
                  </span>
                </span>
              )}

              <div className="inline-flex items-center gap-1.5 text-slate-700">
                <span className="font-sans font-semibold text-slate-600">Opacity:</span>
                <input
                  type="range"
                  min={15}
                  max={85}
                  step={5}
                  value={Math.round(surfaceOpacity * 100)}
                  onChange={(e) => setSurfaceOpacity(Number(e.target.value) / 100)}
                  className="w-20 accent-cyan-600 cursor-pointer"
                />
                <span className="w-8 text-right tabular-nums">{Math.round(surfaceOpacity * 100)}%</span>
              </div>
            </div>
          </div>
        )}

        {/* Row 2.5C: Interactive 3D Distance Measurements & Pinned Labels Bar */}
        {(measureMode || measurements.length > 0 || pinnedLabels.length > 0) && (
          <div className="pt-2 border-t border-amber-200/80 bg-amber-50/45 -mx-4 px-4 pb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
            <div className="flex flex-wrap items-center gap-1.5">
              {measureMode && (
                <span className="inline-flex items-center gap-1.5 text-amber-950 font-sans font-semibold mr-1">
                  <Ruler className="w-3.5 h-3.5 text-amber-600" />
                  {pendingMeasureAtom ? (
                    <>
                      Point 1:{' '}
                      <span className="font-mono px-1.5 py-0.5 rounded bg-white border border-amber-300 text-amber-900">
                        {pendingMeasureAtom.modelLabel} · {pendingMeasureAtom.chain}:{pendingMeasureAtom.resn}
                        {pendingMeasureAtom.resi}.{pendingMeasureAtom.atom}
                      </span>
                      → Click 2nd atom to measure Å
                      <button
                        type="button"
                        onClick={() => setPendingMeasureAtom(null)}
                        className="ml-1 px-1.5 py-0.5 rounded border border-amber-300 bg-white text-amber-800 hover:bg-amber-100 cursor-pointer"
                      >
                        Cancel (Esc)
                      </button>
                    </>
                  ) : (
                    'Measure Mode ON: Click any 2 atoms (same or different structures) to measure Å (Esc to exit)'
                  )}
                </span>
              )}

              {measurements.map((m) => (
                <span
                  key={m.id}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-amber-300 text-slate-800 hover:border-amber-500 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => focusMeasurement(m)}
                    className="inline-flex items-center gap-1 cursor-pointer text-left"
                    title="Click to smoothly focus 3D camera on this distance measurement"
                  >
                    <span className="text-slate-600">
                      {m.a.modelLabel} {m.a.resn}
                      {m.a.resi}.{m.a.atom} ↔ {m.b.modelLabel} {m.b.resn}
                      {m.b.resi}.{m.b.atom}:
                    </span>
                    <strong className="text-amber-700">{m.distance.toFixed(2)} Å</strong>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setMeasurements((prev) => prev.filter((item) => item.id !== m.id))
                    }
                    className="text-slate-400 hover:text-rose-600 cursor-pointer ml-0.5"
                    title="Remove measurement"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}

              {pinnedLabels.map((pin) => (
                <span
                  key={pin.id}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white border border-blue-200 text-slate-800 hover:border-blue-400 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => focusResidueAnchor(pin.chain, pin.resi)}
                    className="inline-flex items-center gap-1 cursor-pointer text-left"
                    title="Click to focus 3D camera on this pinned residue"
                  >
                    <Pin className="w-2.5 h-2.5 text-blue-600" />
                    <span>
                      {pin.modelLabel} · {pin.resn}
                      {pin.resi}
                    </span>
                    <span className="text-slate-400">[{pin.region}]</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPinnedLabels((prev) => prev.filter((item) => item.id !== pin.id))
                    }
                    className="text-slate-400 hover:text-rose-600 cursor-pointer ml-0.5"
                    title="Unpin residue label"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              {measurements.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setMeasurements([]);
                    setPendingMeasureAtom(null);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-amber-300 bg-white text-amber-900 hover:bg-amber-100 font-sans font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="w-3 h-3" />
                  Clear Å ({measurements.length})
                </button>
              )}
              {pinnedLabels.length > 0 && (
                <button
                  type="button"
                  onClick={() => setPinnedLabels([])}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 font-sans font-semibold cursor-pointer whitespace-nowrap"
                  title="Clear all click-pinned 3D residue labels"
                >
                  <Pin className="w-3 h-3" />
                  Clear Pins ({pinnedLabels.length})
                </button>
              )}
            </div>
          </div>
        )}

        {/* Row 3: Multi-Structure Overlay & Custom Per-Chain Color Studio */}
        {showOverlayManager && (
          <div className="pt-3 border-t border-slate-200 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Palette className="w-3.5 h-3.5 text-blue-700" />
                <span className="text-xs font-bold text-slate-900">
                  Superposed Structures &amp; Per-Chain Colors
                </span>
                <span className="text-[11px] font-mono text-slate-500">
                  Each structure supports independent CDR / Chain / pLDDT mode &amp; chain colors
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {onToggleOverlayCandidate && addableCandidates.length > 0 && (
                  <div className="inline-flex items-center gap-1">
                    <select
                      value={selectedAddCandidateKey}
                      onChange={(e) => setSelectedAddCandidateKey(e.target.value)}
                      className="max-w-[210px] px-2 py-1 text-[11px] font-mono bg-slate-50 border border-slate-300 rounded-md text-slate-800 focus:outline-none focus:border-blue-500"
                      title="Select any additional structure to superpose onto the 3D scene"
                    >
                      <option value="">+ Add structure to overlay...</option>
                      {addableCandidates.slice(0, 120).map((r) => {
                        const k = `${r.CleanNo || r.No}_${r.Name}`;
                        const rmsd =
                          r.AF3_total_CDR_RMSD !== null ? ` (${r.AF3_total_CDR_RMSD.toFixed(2)} Å)` : '';
                        return (
                          <option key={k} value={k}>
                            {formatShortCandidateLabel(r)}
                            {rmsd}
                          </option>
                        );
                      })}
                    </select>
                    <button
                      type="button"
                      onClick={handleAddSelectedCandidate}
                      disabled={!selectedAddCandidateKey}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                    >
                      <Plus className="w-3 h-3" />
                      Add
                    </button>
                  </div>
                )}

                {onUploadLocalOverlayPdb && (
                  <>
                    <input
                      ref={localFileInputRef}
                      type="file"
                      accept=".pdb,.ent,text/plain"
                      onChange={handleLocalPdbFileSelect}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => localFileInputRef.current?.click()}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                      title="Upload any local .pdb file to superpose onto the current 3D view"
                    >
                      <Upload className="w-3 h-3" />
                      Upload .pdb
                    </button>
                  </>
                )}

                {visibleCount < sceneEntries.filter((e) => e.pdb).length && (
                  <button
                    type="button"
                    onClick={showAllStructures}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md border border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100 cursor-pointer whitespace-nowrap"
                    title="Make all loaded structures visible"
                  >
                    <Eye className="w-3 h-3" />
                    Show All
                  </button>
                )}

                <button
                  type="button"
                  onClick={resetAllChainColors}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                  title="Reset all chain, CDR loop, and CDR stick colors to defaults"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset Colors
                </button>

                {overlayStructures.length > 0 && onClearOverlays && (
                  <button
                    type="button"
                    onClick={onClearOverlays}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded-md border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 cursor-pointer whitespace-nowrap"
                    title="Remove all extra overlaid structures"
                  >
                    <Trash2 className="w-3 h-3" />
                    Clear Extras ({overlayStructures.length})
                  </button>
                )}
              </div>
            </div>

            {/* Per-Structure Compact Control Rows */}
            <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl bg-slate-50/70">
              {sceneEntries.length === 0 ? (
                <div className="px-3 py-2.5 text-xs font-mono text-slate-500">
                  Waiting for PDB structures to load...
                </div>
              ) : (
                sceneEntries.map((entry, idx) => {
                  const cfg = getEntryVisual(entry, idx);
                  const isRef = effectiveReference?.id === entry.id;
                  const alignInfo = kabschById[entry.id];
                  const isSoloed =
                    sceneEntries.length > 1 &&
                    cfg.visible &&
                    visibleCount === 1;

                  return (
                    <div
                      key={entry.id}
                      className={`px-3 py-2 flex flex-wrap items-center justify-between gap-2.5 transition-colors ${
                        cfg.visible ? 'bg-white' : 'bg-slate-50/80 opacity-65'
                      }`}
                    >
                      {/* Left: Visibility + Solo + Structure Name + Ref Anchor */}
                      <div className="flex items-center gap-1.5 min-w-[205px]">
                        <button
                          type="button"
                          onClick={() => updateEntryVisual(entry.id, { visible: !cfg.visible })}
                          className={`p-1 rounded-md border cursor-pointer transition-colors ${
                            cfg.visible
                              ? 'bg-blue-50 border-blue-200 text-blue-700 hover:bg-blue-100'
                              : 'bg-white border-slate-300 text-slate-400 hover:text-slate-700'
                          }`}
                          title={cfg.visible ? `Hide ${entry.label}` : `Show ${entry.label}`}
                        >
                          {cfg.visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                        </button>

                        {sceneEntries.length > 1 && (
                          <button
                            type="button"
                            onClick={() => soloEntry(entry.id)}
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-mono font-bold cursor-pointer transition-colors ${
                              isSoloed
                                ? 'bg-blue-600 border-blue-600 text-white'
                                : 'bg-white border-slate-200 text-slate-500 hover:border-blue-300 hover:text-blue-700'
                            }`}
                            title={
                              isSoloed
                                ? 'Click again to restore all structures'
                                : `Isolate only ${entry.label}`
                            }
                          >
                            S
                          </button>
                        )}

                        <div className="min-w-0 ml-0.5">
                          <div className="flex items-center gap-1.5">
                            <span
                              className="text-xs font-mono font-bold text-slate-900 truncate max-w-[155px]"
                              title={entry.subLabel || entry.label}
                            >
                              {entry.label}
                            </span>
                            {isRef ? (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-mono font-bold text-orange-700">
                                <Pin className="w-2.5 h-2.5" />
                                REF
                              </span>
                            ) : (
                              entry.pdb && (
                                <button
                                  type="button"
                                  onClick={() => setReferenceId(entry.id)}
                                  className="text-[10px] font-mono font-semibold text-slate-500 hover:text-blue-700 underline underline-offset-2 cursor-pointer whitespace-nowrap"
                                  title={`Align all other structures onto ${entry.label}`}
                                >
                                  Set Ref
                                </button>
                              )
                            )}
                          </div>
                          <div className="text-[10px] font-mono text-slate-500 tabular-nums">
                            {entry.loading ? (
                              <span className="inline-flex items-center gap-1 text-blue-600">
                                <Loader2 className="w-2.5 h-2.5 animate-spin" /> Loading PDB...
                              </span>
                            ) : entry.error ? (
                              <span className="text-rose-600">{entry.error}</span>
                            ) : isRef ? (
                              <span>Anchor coordinate frame</span>
                            ) : alignInfo ? (
                              <span>
                                FR {alignInfo.frameworkCaRmsd.toFixed(2)} Å
                                {alignInfo.cdrCaRmsd !== null &&
                                  ` · CDR Cα ${alignInfo.cdrCaRmsd.toFixed(2)} Å`}
                              </span>
                            ) : (
                              <span>—</span>
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Middle: Per-Structure Independent Color Mode + Per-Chain Color Pickers */}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {/* Independent Per-Structure Color Mode Switch */}
                        <div
                          className="inline-flex p-0.5 bg-slate-100 rounded-md border border-slate-200 text-[10px] font-mono"
                          title={`独立设置 ${entry.label} 的着色模式（不影响其他结构）`}
                        >
                          {(
                            [
                              { id: 'cdr', label: 'CDR', disabled: Boolean(entry.isLocalUpload) },
                              { id: 'chains', label: 'Chain', disabled: false },
                              { id: 'plddt', label: 'pLDDT', disabled: false },
                            ] as const
                          ).map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              disabled={m.disabled}
                              onClick={() => updateEntryVisual(entry.id, { colorMode: m.id })}
                              className={`px-1.5 py-0.5 rounded font-semibold cursor-pointer transition-colors disabled:opacity-35 disabled:cursor-not-allowed ${
                                cfg.colorMode === m.id
                                  ? 'bg-white text-blue-700 shadow-2xs'
                                  : 'text-slate-600 hover:text-slate-950'
                              }`}
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>

                        {entry.chains.map((ch) => {
                          const chHex = cfg.chainColors[ch] || '#2563EB';
                          const isSwatchOpen =
                            openSwatchTarget?.entryId === entry.id && openSwatchTarget?.chain === ch;

                          return (
                            <div
                              key={ch}
                              data-swatch-popover="true"
                              className="relative inline-flex items-center"
                            >
                              <div className="inline-flex items-center gap-1.5 pl-1.5 pr-1 py-0.5 rounded-md border border-slate-200 bg-slate-50 text-[11px] font-mono text-slate-800">
                                <label
                                  className="relative inline-flex items-center cursor-pointer"
                                  title={`Pick custom color for ${entry.label} ${formatChainDisplay(ch, isVhh, entry.isLocalUpload)} (${chHex})`}
                                >
                                  <span
                                    className="w-4 h-4 rounded-xs border border-black/15 inline-block shrink-0"
                                    style={{ backgroundColor: chHex }}
                                  />
                                  <input
                                    type="color"
                                    value={chHex}
                                    onChange={(e) => {
                                      updateEntryVisual(entry.id, {
                                        chainColorPatch: { [ch]: e.target.value },
                                        ...(cfg.colorMode === 'plddt' ? { colorMode: 'chains' } : {}),
                                      });
                                    }}
                                    className="sr-only"
                                  />
                                </label>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setOpenSwatchTarget(
                                      isSwatchOpen ? null : { entryId: entry.id, chain: ch }
                                    )
                                  }
                                  className="font-semibold text-slate-700 hover:text-blue-700 cursor-pointer whitespace-nowrap px-0.5"
                                  title="Quick color presets"
                                >
                                  {formatChainDisplay(ch, isVhh, entry.isLocalUpload)}
                                </button>
                              </div>

                              {isSwatchOpen && (
                                <div className="absolute left-0 top-full mt-1 z-30 p-2 rounded-lg bg-white border border-slate-300 shadow-lg w-[186px] space-y-1.5">
                                  <div className="flex items-center justify-between text-[10px] font-mono text-slate-600">
                                    <span>{formatChainDisplay(ch, isVhh, entry.isLocalUpload)}</span>
                                    <button
                                      type="button"
                                      onClick={() => setOpenSwatchTarget(null)}
                                      className="text-slate-400 hover:text-slate-700 cursor-pointer"
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  </div>
                                  <div className="grid grid-cols-5 gap-1">
                                    {QUICK_CHAIN_SWATCHES.map((sw) => (
                                      <button
                                        key={sw}
                                        type="button"
                                        onClick={() => {
                                          updateEntryVisual(entry.id, {
                                            chainColorPatch: { [ch]: sw },
                                            ...(cfg.colorMode === 'plddt' ? { colorMode: 'chains' } : {}),
                                          });
                                          setOpenSwatchTarget(null);
                                        }}
                                        className={`w-6 h-6 rounded border cursor-pointer transition-transform hover:scale-110 ${
                                          chHex.toLowerCase() === sw.toLowerCase()
                                            ? 'ring-2 ring-blue-600 border-white'
                                            : 'border-black/15'
                                        }`}
                                        style={{ backgroundColor: sw }}
                                        title={sw}
                                      />
                                    ))}
                                  </div>
                                  <div className="pt-1 border-t border-slate-100 flex items-center justify-between gap-1.5">
                                    <span className="text-[10px] font-mono text-slate-500">Custom:</span>
                                    <input
                                      type="color"
                                      value={chHex}
                                      onChange={(e) => {
                                        updateEntryVisual(entry.id, {
                                          chainColorPatch: { [ch]: e.target.value },
                                          ...(cfg.colorMode === 'plddt' ? { colorMode: 'chains' } : {}),
                                        });
                                      }}
                                      className="w-7 h-5 p-0 border border-slate-300 rounded cursor-pointer"
                                    />
                                    <span className="text-[10px] font-mono text-slate-700 uppercase">
                                      {chHex}
                                    </span>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      {/* Right: Per-Structure CDR Sticks Toggle + Opacity + Ribbon/Tube + Aligned Download + Remove */}
                      <div className="flex items-center gap-2">
                        {showCdrSidechains && !entry.isLocalUpload && (
                          <button
                            type="button"
                            onClick={() =>
                              updateEntryVisual(entry.id, {
                                showCdrSticks: !cfg.showCdrSticks,
                              })
                            }
                            className={`px-1.5 py-0.5 rounded border text-[10px] font-mono font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                              cfg.showCdrSticks
                                ? 'bg-rose-50 border-rose-300 text-rose-800 hover:bg-rose-100'
                                : 'bg-white border-slate-300 text-slate-400 hover:text-slate-700'
                            }`}
                            title={
                              cfg.showCdrSticks
                                ? `Hide CDR sidechain sticks on ${entry.label}`
                                : `Show CDR sidechain sticks on ${entry.label}`
                            }
                          >
                            Sticks {cfg.showCdrSticks ? 'ON' : 'OFF'}
                          </button>
                        )}

                        <div className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-600">
                          <input
                            type="range"
                            min={20}
                            max={100}
                            step={5}
                            value={Math.round(cfg.opacity * 100)}
                            onChange={(e) =>
                              updateEntryVisual(entry.id, {
                                opacity: Number(e.target.value) / 100,
                              })
                            }
                            className="w-16 accent-blue-600 cursor-pointer"
                            title={`Opacity for ${entry.label}`}
                          />
                          <span className="w-8 text-right tabular-nums">
                            {Math.round(cfg.opacity * 100)}%
                          </span>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            updateEntryVisual(entry.id, {
                              style:
                                cfg.style === 'cartoon'
                                  ? 'tube'
                                  : cfg.style === 'tube'
                                    ? 'line'
                                    : 'cartoon',
                            })
                          }
                          className="px-1.5 py-0.5 rounded bg-slate-50 border border-slate-300 text-[10px] font-mono font-semibold text-slate-700 hover:border-blue-400 cursor-pointer whitespace-nowrap min-w-[48px]"
                          title="Cycle representation: Ribbon Cartoon → C-alpha Tube → Wireframe Line"
                        >
                          {cfg.style === 'cartoon' ? 'Ribbon' : cfg.style === 'tube' ? 'Tube' : 'Line'}
                        </button>

                        {entry.pdb && (
                          <button
                            type="button"
                            onClick={() => downloadAlignedEntryPdb(entry)}
                            className="p-1 rounded border border-slate-200 bg-white text-slate-600 hover:text-blue-700 hover:border-blue-300 cursor-pointer"
                            title={`Download Kabsch-aligned PDB for ${entry.label}`}
                          >
                            <Download className="w-3 h-3" />
                          </button>
                        )}

                        {entry.kind === 'overlay' && onRemoveOverlay && (
                          <button
                            type="button"
                            onClick={() => onRemoveOverlay(entry.id)}
                            className="p-1 rounded border border-slate-200 bg-white text-slate-500 hover:text-rose-700 hover:border-rose-300 hover:bg-rose-50 cursor-pointer"
                            title={`Remove ${entry.label} from 3D overlay`}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {/* Demo fallback notice */}
      {isApproximateDemo && demoNote && (
        <div className="px-4 py-2.5 rounded-xl bg-amber-50/90 border border-amber-200 text-xs text-amber-900">
          <strong className="font-semibold">Demo Reference PDB Proxy:</strong> {demoNote}
        </div>
      )}

      {/* Main WebGL Viewport + Legend + Focus Strip */}
      <div className="tech-card rounded-2xl overflow-hidden">
        {/* Live Kabsch Precision & Color Legend */}
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2.5 text-[11px] font-mono tabular-nums">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {(() => {
              const visWithCfg = sceneEntries
                .map((entry, idx) => ({ entry, cfg: getEntryVisual(entry, idx) }))
                .filter(({ entry, cfg }) => cfg.visible && entry.pdb);
              const anyPlddt =
                visWithCfg.some(({ cfg }) => cfg.colorMode === 'plddt') ||
                (showCdrSidechains && cdrStickColorMode === 'plddt') ||
                (showSurface && surfaceColorMode === 'plddt');
              const anyCdr =
                visWithCfg.some(({ entry, cfg }) => !entry.isLocalUpload && cfg.colorMode === 'cdr') ||
                (showCdrSidechains && cdrStickColorMode === 'cdr') ||
                (showSurface && surfaceColorMode === 'cdr');
              const anyHydro = showSurface && surfaceColorMode === 'hydrophobicity';

              return (
                <>
                  {visWithCfg.map(({ entry, cfg }) => (
                    <span
                      key={entry.id}
                      className="inline-flex items-center gap-1 text-slate-800 font-semibold"
                    >
                      {cfg.colorMode === 'plddt' ? (
                        <span
                          className="w-2.5 h-2.5 rounded-xs inline-block"
                          style={{
                            background: 'linear-gradient(135deg, #0053D6 0%, #0EA5E9 50%, #F59E0B 100%)',
                          }}
                          title={`${entry.label}: AF3 pLDDT`}
                        />
                      ) : (
                        entry.chains.map((ch) => (
                          <span
                            key={ch}
                            className="w-2.5 h-2.5 rounded-xs inline-block border border-black/10"
                            style={{ backgroundColor: cfg.chainColors[ch] }}
                            title={`${entry.label} ${formatChainDisplay(ch, isVhh, entry.isLocalUpload)}`}
                          />
                        ))
                      )}
                      <span>{entry.label}</span>
                      <span className="text-[10px] font-normal text-slate-500">
                        ({cfg.colorMode === 'plddt' ? 'pLDDT' : cfg.colorMode === 'cdr' ? 'CDR' : 'Chain'})
                      </span>
                    </span>
                  ))}

                  {anyCdr && (
                    <>
                      <span className="text-slate-300">|</span>
                      {cdrFocusButtons.map((b) => (
                        <span
                          key={b.label}
                          className="inline-flex items-center gap-1 text-slate-800 font-semibold"
                        >
                          <span
                            className="w-2.5 h-2.5 rounded-xs inline-block"
                            style={{ backgroundColor: b.hex }}
                          />
                          {b.label}
                        </span>
                      ))}
                    </>
                  )}

                  {anyPlddt && (
                    <>
                      <span className="text-slate-300">|</span>
                      <span className="font-semibold text-slate-700">pLDDT:</span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-xs bg-[#0053D6] inline-block" />≥90
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-xs bg-[#0EA5E9] inline-block" />70–90
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-xs bg-[#F59E0B] inline-block" />50–70
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-xs bg-[#EA580C] inline-block" />&lt;50
                      </span>
                    </>
                  )}

                  {anyHydro && (
                    <>
                      <span className="text-slate-300">|</span>
                      <span className="font-semibold text-slate-700">Surface:</span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-xs bg-[#DC2626] inline-block" />Hydrophobic
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="w-2 h-2 rounded-xs bg-[#0284C7] inline-block" />Hydrophilic
                      </span>
                    </>
                  )}
                </>
              );
            })()}
            <span className="text-slate-300">|</span>
            <span className="inline-flex items-center gap-1 text-slate-700" title="Ball-and-Stick CPK element colors">
              <span className="w-2 h-2 rounded-full bg-emerald-600 inline-block" />Var-C
              <span className="w-2 h-2 rounded-full bg-orange-600 inline-block ml-1" />0001-C
              <span className="w-2 h-2 rounded-full bg-blue-600 inline-block ml-1" />N
              <span className="w-2 h-2 rounded-full bg-red-500 inline-block ml-1" />O
              <span className="w-2 h-2 rounded-full bg-yellow-500 inline-block ml-1" />S
            </span>
          </div>

          {primaryKabsch && effectiveReference?.id !== 'primary' && !isSameAsParental && (
            <div className="flex flex-wrap items-center gap-2.5 text-[11px]">
              <span className="text-slate-700">
                FR Cα RMSD: <strong className="text-blue-700">{primaryKabsch.frameworkCaRmsd.toFixed(3)} Å</strong>
              </span>
              {primaryKabsch.cdrCaRmsd !== null && (
                <span className="text-slate-700">
                  CDR Cα RMSD: <strong className="text-rose-700">{primaryKabsch.cdrCaRmsd.toFixed(3)} Å</strong>
                </span>
              )}
              <span className="text-slate-500">{primaryKabsch.matchedFrameworkAtoms} FR Cα</span>
              <InfoTooltip
                title="前端实时 Kabsch FR 叠合读数"
                meaning="基于骨架区 (FR) Cα 原子做刚体叠合后实时计算的 FR Cα RMSD 与 CDR Cα RMSD，用于验证 3D 空间对齐精度（主表中的权威全原子 AF3_total_CDR_RMSD 由后端 AF3 结构分析计算并展示在下方各 CDR 环卡片中）。"
              />
            </div>
          )}
        </div>

        {/* 3Dmol WebGL Canvas */}
        <div
          className={`relative w-full transition-[height] duration-200 bg-slate-50 ${
            isExpandedCanvas ? 'h-[74vh] min-h-[620px]' : 'h-[520px]'
          }`}
        >
          <div ref={containerRef} className="w-full h-full cursor-crosshair" style={{ position: 'relative' }} />

          {loading && (
            <div className="absolute inset-0 bg-white/80 backdrop-blur-xs flex flex-col items-center justify-center gap-2 text-sm text-slate-700 z-10">
              <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
              <span className="font-mono text-xs">Loading AF3 PDB structures...</span>
            </div>
          )}

          {!loading && error && !effectiveReference?.pdb && (
            <div className="absolute inset-0 bg-white/90 flex flex-col items-center justify-center p-6 text-center z-10">
              <p className="text-sm font-semibold text-rose-700">AF3 PDB Unavailable</p>
              <p className="text-xs font-mono text-slate-600 mt-1 max-w-md">{error}</p>
            </div>
          )}

          {/* Top-Right Floating Quick-Camera & Viewport HUD */}
          {!loading && Boolean(effectiveReference?.pdb) && (
            <div
              className={`absolute top-3 right-3 z-10 inline-flex items-center gap-1 p-1 rounded-lg border shadow-xs text-[11px] font-mono ${
                darkCanvas
                  ? 'bg-slate-900/88 border-slate-700 text-slate-200'
                  : 'bg-white/92 border-slate-200 text-slate-700'
              }`}
            >
              <button
                type="button"
                onClick={focusParatope}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-semibold cursor-pointer transition-colors ${
                  activeFocus === 'PARATOPE'
                    ? 'bg-blue-600 text-white'
                    : darkCanvas
                      ? 'hover:bg-slate-800'
                      : 'hover:bg-slate-100'
                }`}
                title="Focus camera directly onto all CDR1–3 antigen-binding loops (Paratope)"
              >
                <Compass className="w-3 h-3" />
                Paratope
              </button>
              <button
                type="button"
                onClick={rotateQuarterTurn}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-semibold cursor-pointer transition-colors ${
                  darkCanvas ? 'hover:bg-slate-800' : 'hover:bg-slate-100'
                }`}
                title="Smooth 90° Y-axis rotation"
              >
                <RotateCw className="w-3 h-3" />
                90°
              </button>
              <button
                type="button"
                onClick={resetCamera}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded-md font-semibold cursor-pointer transition-colors ${
                  activeFocus === 'ALL'
                    ? darkCanvas
                      ? 'bg-slate-800 text-blue-300'
                      : 'bg-blue-50 text-blue-700'
                    : darkCanvas
                      ? 'hover:bg-slate-800'
                      : 'hover:bg-slate-100'
                }`}
                title="Fit full antibody domain in viewport"
              >
                Fit
              </button>
              <span className={darkCanvas ? 'text-slate-700' : 'text-slate-300'}>|</span>
              <button
                type="button"
                onClick={() => setIsExpandedCanvas((v) => !v)}
                className={`p-1 rounded-md cursor-pointer transition-colors ${
                  isExpandedCanvas
                    ? 'bg-blue-600 text-white'
                    : darkCanvas
                      ? 'hover:bg-slate-800'
                      : 'hover:bg-slate-100'
                }`}
                title={isExpandedCanvas ? 'Restore standard viewport height (Esc)' : 'Expand 3D viewport height'}
              >
                {isExpandedCanvas ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              </button>
            </div>
          )}

          {/* Live Atom Hover Readout HUD */}
          {!loading && Boolean(effectiveReference?.pdb) && hoveredAtom && (
            <div
              className={`pointer-events-none absolute top-3 left-3 px-3 py-1.5 rounded-lg text-xs font-mono border shadow-sm z-10 ${
                darkCanvas
                  ? 'bg-slate-900/92 border-slate-700 text-slate-100'
                  : 'bg-white/95 border-slate-300 text-slate-900'
              }`}
            >
              <span className="inline-flex items-center gap-1.5 font-bold">
                <span
                  className="w-2.5 h-2.5 rounded-xs inline-block"
                  style={{ backgroundColor: hoveredAtom.modelColor }}
                />
                {hoveredAtom.modelLabel}
              </span>
              <span className="mx-1.5 text-slate-400">·</span>
              <span>
                Chain {hoveredAtom.chain} ({isVhh ? 'VHH' : hoveredAtom.chain === 'B' ? 'VL' : hoveredAtom.chain === 'A' ? 'VH' : hoveredAtom.chain})
              </span>
              <span className="mx-1.5 text-slate-400">·</span>
              <strong>
                {hoveredAtom.resn} {hoveredAtom.resi}
              </strong>
              <span className="mx-1.5 text-slate-400">·</span>
              <span>Atom {hoveredAtom.atom}</span>
              <span className="mx-1.5 text-slate-400">·</span>
              <span className="text-cyan-700 font-semibold">{hoveredAtom.region}</span>
              {hoveredAtom.bFactor !== undefined && (
                <>
                  <span className="mx-1.5 text-slate-400">·</span>
                  <span>pLDDT {hoveredAtom.bFactor.toFixed(1)}</span>
                </>
              )}
            </div>
          )}

          {!loading && Boolean(effectiveReference?.pdb) && (
            <div
              className={`pointer-events-none absolute bottom-3 left-3 px-2.5 py-1 rounded-md text-[11px] font-mono border ${
                measureMode
                  ? 'bg-amber-50/95 border-amber-300 text-amber-950'
                  : darkCanvas
                    ? 'bg-slate-900/85 border-slate-700 text-slate-300'
                    : 'bg-white/92 border-slate-200 text-slate-600'
              }`}
            >
              {measureMode
                ? 'Measure Mode: Click 2 Atoms for 3D Å Distance · Esc: Exit · Drag: Rotate · Scroll: Zoom'
                : 'Drag: Rotate · Scroll: Zoom · Right-Drag: Pan · Hover: Inspect · Click Atom: Pin Label'}
            </div>
          )}
        </div>

        {/* Bottom Camera Focus Strip: CDR Loops & Atomic Sites */}
        <div className="px-4 py-3 bg-white border-t border-slate-200 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 font-mono mr-1">
                CDR Loop Focus:
                <InfoTooltip
                  title="CDR 环快速聚焦镜头 (CDR Loop Focus)"
                  meaning="点击任一 CDR1–3 按钮可将 3D 视角平滑推近至对应抗原结合环及其 ±2 邻域残基；点击 Full Fv / Full VHH 复位全局视角。"
                />
              </span>
              <button
                type="button"
                onClick={resetCamera}
                className={`px-2.5 py-1 text-xs font-mono font-semibold rounded-md border cursor-pointer transition-colors ${
                  activeFocus === 'ALL'
                    ? 'bg-blue-600 border-blue-600 text-white'
                    : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {isVhh ? 'Full VHH' : 'Full Fv'}
              </button>
              {cdrFocusButtons.map((b) => {
                const isAct = activeFocus === b.label;
                return (
                  <button
                    key={b.label}
                    type="button"
                    onClick={() => focusCdrLoop(b.chain, b.interval)}
                    style={
                      isAct
                        ? { backgroundColor: b.hex, borderColor: b.hex, color: '#FFFFFF' }
                        : { backgroundColor: b.bgHex, borderColor: b.borderHex, color: b.textHex }
                    }
                    className="px-2.5 py-1 text-xs font-mono font-semibold rounded-md border cursor-pointer transition-all hover:opacity-90"
                    title={`Focus camera on ${b.label} (${b.interval.start}–${b.interval.end})`}
                  >
                    {b.label}
                    <span className="ml-1 opacity-75 text-[10px]">
                      {b.interval.start}–{b.interval.end}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="text-[11px] font-mono text-slate-500 truncate max-w-md">
              {sceneEntries.length} structure(s) loaded · Ref: {effectiveReference?.label || '—'}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100">
            <span className="text-[11px] font-semibold text-emerald-800 font-mono mr-1">
              {isSameAsParental
                ? `0001 Framework Diff Sites (${displayedSites.length}):`
                : isHumanizedBaseline
                  ? `0001→0002 Humanization Sites (${displayedSites.length}):`
                  : `Back-Mutation Sites (${displayedSites.length}):`}
            </span>
            {displayedSites.length === 0 ? (
              <span className="text-xs text-slate-500 font-mono">No residue differences detected.</span>
            ) : (
              displayedSites.slice(0, 28).map((m) => {
                const displayLbl = isVhh ? m.fullLabel.replace(/^VH:/, 'VHH:') : m.fullLabel;
                const isAct = activeFocus === displayLbl;
                return (
                  <button
                    key={m.fullLabel}
                    type="button"
                    onClick={() => focusSite(m)}
                    className={`px-2 py-0.5 text-xs font-mono font-semibold rounded-md border cursor-pointer transition-colors ${
                      isAct
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : isSameAsParental
                          ? 'bg-orange-50 border-orange-300 text-orange-900 hover:bg-orange-100'
                          : 'bg-emerald-50 border-emerald-300 text-emerald-900 hover:bg-emerald-100'
                    }`}
                    title={`Zoom to ${displayLbl} (0001: ${m.parentalAA || m.mutAA}, 0002: ${m.humAA}, Var: ${m.mutAA})`}
                  >
                    {displayLbl}
                  </button>
                );
              })
            )}
          </div>
        </div>
      </div>

      {/* Per-CDR AF3 RMSD Cards */}
      {candidate && cdrMetricCards.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between px-0.5">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-slate-800">
                Per-CDR Loop AF3 RMSD Breakdown (vs. 0001 Parental)
              </span>
              <InfoTooltip
                title="各 CDR 子环 AlphaFold3 结构偏差卡片 (All-Atom / Cα RMSD)"
                meaning="大号数字为全原子 RMSD（含侧链，单位 Å），右侧为骨架 Cα RMSD。色阶含义：≤0.50 Å 极优（翠绿）、0.51–1.00 Å 良好（蓝色）、1.01–1.50 Å 轻度偏移（琥珀）、>1.50 Å 显著偏移（玫红）。"
                recommended="重点检查 VH-CDR3（或 VHH-CDR3）：它是抗原结合最核心的环，点击任意卡片即可立即将 3D 相机聚焦至该环。"
              />
            </div>
            <span className="text-[11px] font-mono text-slate-500">
              Click any CDR card to focus 3D camera
            </span>
          </div>
          <div
            className={`grid gap-2.5 ${
              isVhh ? 'grid-cols-1 sm:grid-cols-3' : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-6'
            }`}
          >
            {cdrMetricCards.map((item) => {
              const tok = getCdrColorToken(item.chain, item.cdrName);
              const customHex = customCdrColors[tok.key] || tok.hex;
              const val = item.allAtom;
              const tone =
                val === null
                  ? 'text-slate-400'
                  : val <= 0.5
                    ? 'text-emerald-700'
                    : val <= 1.0
                      ? 'text-blue-700'
                      : val <= 1.5
                        ? 'text-amber-700'
                        : 'text-rose-700';
              const interval = (item.chain === 'VH' ? cdrs.vh : cdrs.vl).find(
                (c) => c.name.toUpperCase() === item.cdrName
              );
              const cardFocusLabel = isVhh ? tok.vhhShortLabel : tok.shortLabel;
              const isCardFocused = activeFocus === cardFocusLabel;
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => interval && focusCdrLoop(item.chain, interval)}
                  className={`text-left bg-white border rounded-xl px-3.5 py-2.5 flex flex-col justify-between transition-colors cursor-pointer ${
                    isCardFocused
                      ? 'border-blue-500 ring-1 ring-blue-500/30'
                      : 'border-slate-200 hover:border-slate-400'
                  }`}
                  title={interval ? `Click to focus ${item.label} (${interval.start}–${interval.end})` : item.label}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-mono font-bold" style={{ color: tok.textHex }}>
                      <span className="w-2 h-2 rounded-xs inline-block" style={{ backgroundColor: customHex }} />
                      {item.label}
                    </span>
                    {interval && (
                      <span className="text-[10px] font-mono text-slate-400">
                        {interval.start}–{interval.end}
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex items-baseline justify-between gap-1 font-mono tabular-nums">
                    <span className={`text-lg font-bold ${tone}`}>
                      {val !== null ? val.toFixed(2) : '—'}
                      <span className="text-[10px] font-normal text-slate-400 ml-0.5">Å</span>
                    </span>
                    <span className="text-[11px] text-slate-500">
                      AF3 Cα {item.ca !== null ? item.ca.toFixed(2) : '—'}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Interactive Atomic Sidechain & 0001 Reference Comparison Table */}
      {displayedSites.length > 0 && (
        <div className="tech-card rounded-2xl overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h4 className="text-xs font-bold text-slate-900">
                {isSameAsParental
                  ? '0001 Parental Framework Difference Residues'
                  : 'Mutation & 0001 Parental Sidechain Comparison'}
              </h4>
              <InfoTooltip
                title="突变位点与 0001 母本原子侧链对照表"
                meaning="列出当前 3D 视图中渲染为球棍模型的每个氨基酸位点，对比 0001 鼠源母本、0002 原始人源化及候选变体的残基类型，并给出 Kabsch 叠合后的精确 Cα 空间位移 (Å)。"
                method="点击任意一行可自动将 3D 镜头平滑拉近至该残基对，便于检查侧链构象回复程度。"
              />
            </div>
            <span className="text-[11px] font-mono text-slate-500">
              Click any row to focus camera · {displayedSites.length} site(s)
            </span>
          </div>
          <div className="overflow-x-auto max-h-[210px] overflow-y-auto">
            <table className="w-full text-xs font-mono tabular-nums border-collapse">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 text-[11px]">
                <tr>
                  <th className="px-3 py-1.5 text-left font-sans">Site</th>
                  <th className="px-3 py-1.5 text-left font-sans">Region</th>
                  <th className="px-3 py-1.5 text-center font-sans text-orange-800">0001 Parental</th>
                  <th className="px-3 py-1.5 text-center font-sans text-slate-600">0002 Humanized</th>
                  <th className="px-3 py-1.5 text-center font-sans text-emerald-800">Candidate</th>
                  <th className="px-3 py-1.5 text-right font-sans">Cα Shift (Å)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayedSites.map((m) => {
                  const displayLbl = isVhh ? m.fullLabel.replace(/^VH:/, 'VHH:') : m.fullLabel;
                  const shift = primaryKabsch?.perResidueCaShift?.[`${m.pdbChain}:${m.pos}`];
                  const region = classifyRegion(m.pdbChain, m.pos, cdrs, isVhh);
                  const isAct = activeFocus === displayLbl;
                  return (
                    <tr
                      key={m.fullLabel}
                      onClick={() => focusSite(m)}
                      className={`cursor-pointer transition-colors ${
                        isAct ? 'bg-emerald-50/80' : 'hover:bg-blue-50/40'
                      }`}
                    >
                      <td className="px-3 py-1.5 font-bold text-slate-900">{displayLbl}</td>
                      <td className="px-3 py-1.5 text-slate-600">{region}</td>
                      <td className="px-3 py-1.5 text-center font-bold text-orange-700">
                        {m.parentalAA || m.mutAA}
                      </td>
                      <td className="px-3 py-1.5 text-center text-slate-600">{m.humAA}</td>
                      <td className="px-3 py-1.5 text-center font-bold text-emerald-700">
                        {isSameAsParental ? m.parentalAA || m.mutAA : m.mutAA}
                      </td>
                      <td className="px-3 py-1.5 text-right text-slate-800">
                        {isSameAsParental
                          ? '0.000'
                          : shift !== undefined
                            ? shift.toFixed(3)
                            : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
