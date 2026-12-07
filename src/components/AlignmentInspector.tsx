import React, { useEffect, useMemo, useState } from 'react';
import { Crosshair, Dna, Lock, SlidersHorizontal, Unlock } from 'lucide-react';
import { AntibodyType, MandatorySiteEntry, ParsedChain, S1Mode } from '../types';
import { getModeFilteredMutations } from '../utils/parser';
import { CDR_COLOR_MAP, getCdrColorToken, getFrColorToken } from '../utils/cdrColors';
import InfoTooltip from './InfoTooltip';

interface AlignmentInspectorProps {
  antibodyType: AntibodyType;
  vh: ParsedChain | null;
  vl: ParsedChain | null;
  mandatorySites: MandatorySiteEntry[];
  s1Mode: S1Mode;
  onToggleMandatorySite: (chain: 'VH' | 'VL' | 'VHH', label: string) => void;
}

interface DomainSegment {
  label: string;
  start: number;
  end: number;
  isCdr: boolean;
}

interface HoveredResidueInfo {
  chainTag: 'VH' | 'VL' | 'VHH';
  pos: number;
  regionLabel: string;
  origAa: string;
  humAa: string;
  diffChar: string;
  isVernier: boolean;
  isCdr: boolean;
  mutLabel: string | null;
  isLocked: boolean;
  inModePool: boolean;
}

function buildDomainSegments(
  seqLen: number,
  cdrRegions: Array<{ start: number; end: number; name: string }>
): DomainSegment[] {
  if (seqLen <= 0) return [];
  const sorted = [...cdrRegions].sort((a, b) => a.start - b.start);
  const segs: DomainSegment[] = [];
  let cursor = 1;
  let frIdx = 1;

  for (const cdr of sorted) {
    if (cdr.start > cursor) {
      segs.push({ label: `FR${frIdx}`, start: cursor, end: cdr.start - 1, isCdr: false });
      frIdx += 1;
    }
    segs.push({ label: cdr.name, start: cdr.start, end: Math.min(seqLen, cdr.end), isCdr: true });
    cursor = cdr.end + 1;
  }
  if (cursor <= seqLen) {
    segs.push({ label: `FR${frIdx}`, start: cursor, end: seqLen, isCdr: false });
  }
  return segs;
}

export default function AlignmentInspector({
  antibodyType,
  vh,
  vl,
  mandatorySites,
  s1Mode,
  onToggleMandatorySite,
}: AlignmentInspectorProps) {
  const [chainView, setChainView] = useState<'ALL' | 'VH' | 'VL'>('ALL');
  const [rowDensity, setRowDensity] = useState<number>(50);
  const [focusedRegion, setFocusedRegion] = useState<string | null>(null);
  const [hoveredResidue, setHoveredResidue] = useState<HoveredResidueInfo | null>(null);

  const effectiveChainView: 'ALL' | 'VH' | 'VL' =
    !vl && chainView === 'VL' ? 'ALL' : !vh && chainView === 'VH' ? 'ALL' : chainView;

  useEffect(() => {
    setFocusedRegion(null);
    setHoveredResidue(null);
    setChainView((prev) => (!vl && prev === 'VL' ? 'ALL' : !vh && prev === 'VH' ? 'ALL' : prev));
  }, [vh?.headerName, vl?.headerName, antibodyType, vh, vl]);

  const maxSeqLen = useMemo(() => {
    const vhLen = vh ? Math.max(vh.humSeq.length, vh.origSeq.length) : 0;
    const vlLen = vl ? Math.max(vl.humSeq.length, vl.origSeq.length) : 0;
    return Math.max(vhLen, vlLen, 120);
  }, [vh, vl]);

  const sliderMax = useMemo(() => Math.ceil(maxSeqLen / 10) * 10, [maxSeqLen]);
  const isSingleRow = rowDensity >= maxSeqLen;

  const mandatoryKeySet = useMemo(
    () =>
      new Set(
        mandatorySites.map((s) => `${s.chain === 'VHH' ? 'VH' : s.chain}:${s.label.toUpperCase()}`)
      ),
    [mandatorySites]
  );

  const renderChain = (chain: ParsedChain) => {
    const modePool = new Set(getModeFilteredMutations(chain, s1Mode).map((m) => m.pos));
    const mutByPos = new Map(chain.mutationsAll.map((m) => [m.pos, m]));
    const cdrPosMap = new Map<number, ReturnType<typeof getCdrColorToken>>();
    const cdrStartMap = new Map<number, { name: string; token: ReturnType<typeof getCdrColorToken> }>();
    chain.cdrRegions.forEach((r) => {
      const tok = getCdrColorToken(chain.chainType, r.name);
      cdrStartMap.set(r.start, { name: r.name, token: tok });
      for (let p = r.start; p <= r.end; p += 1) cdrPosMap.set(p, tok);
    });
    const vernierSet = new Set(chain.vernierPositions);
    const seqLen = Math.max(chain.humSeq.length, chain.origSeq.length);
    const chainTag: 'VH' | 'VL' | 'VHH' =
      chain.chainType === 'VL' ? 'VL' : antibodyType === 'VHH' ? 'VHH' : 'VH';

    const lockedMuts = chain.mutationsAll.filter((m) =>
      mandatoryKeySet.has(`${chain.chainType}:${m.label.toUpperCase()}`)
    );
    const lockedPosSet = new Set(lockedMuts.map((m) => m.pos));
    const segments = buildDomainSegments(seqLen, chain.cdrRegions);

    const findRegionForPos = (pos: number): string => {
      const seg = segments.find((s) => pos >= s.start && pos <= s.end);
      return seg ? seg.label : 'FR';
    };

    const focusedSegment = focusedRegion
      ? segments.find((s) => `${chain.chainType}:${s.label}` === focusedRegion) || null
      : null;

    const rowSize = rowDensity >= maxSeqLen ? Math.max(1, seqLen) : rowDensity;
    const blockSize = 10;
    const rowStarts: number[] = [];
    for (let s = 0; s < seqLen; s += rowSize) {
      rowStarts.push(s);
    }

    const rulerTicks = [1, 25, 50, 75, 100, seqLen].filter(
      (v, i, arr) => v <= seqLen && (i === 0 || v - arr[i - 1] >= 12)
    );

    const activeHover =
      hoveredResidue && hoveredResidue.chainTag === chainTag ? hoveredResidue : null;

    return (
      <div
        key={chain.chainType}
        className="rounded-2xl border border-slate-200/95 bg-white overflow-hidden shadow-[0_6px_22px_-12px_rgba(15,23,42,0.1)]"
      >
        {/* Unified Chain Telemetry Header */}
        <div className="px-5 py-3.5 bg-gradient-to-r from-slate-50/90 via-white to-sky-50/55 border-b border-slate-200/90 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3.5">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-blue-600 to-cyan-500 text-white flex items-center justify-center shadow-xs shrink-0">
              <Dna className="w-4 h-4" />
            </div>
            <div>
              <div className="flex flex-wrap items-baseline gap-2.5">
                <h4 className="text-[15px] font-bold font-mono text-slate-950">{chain.headerName}</h4>
                <span className="text-xs font-mono font-medium text-slate-600 tabular-nums">
                  {seqLen} aa · {chain.mutationsAll.length} diffs · {chain.vernierPositions.length} Vernier
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 mt-1 text-xs font-mono tabular-nums">
                {chain.cdrRegions.map((r) => {
                  const key = `${chain.chainType}:${r.name}`;
                  const isActive = focusedRegion === key;
                  const tok = getCdrColorToken(chain.chainType, r.name);
                  return (
                    <button
                      key={r.name}
                      type="button"
                      onClick={() => setFocusedRegion((prev) => (prev === key ? null : key))}
                      style={
                        isActive
                          ? { backgroundColor: tok.hex, borderColor: tok.hex, color: '#FFFFFF' }
                          : { backgroundColor: tok.bgHex, borderColor: tok.borderHex, color: tok.textHex }
                      }
                      className="px-1.5 py-0.5 rounded border text-[11px] font-semibold transition-all cursor-pointer hover:opacity-90"
                    >
                      {r.name} <span className={isActive ? 'opacity-90' : 'opacity-75'}>{r.start}–{r.end}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
            <div className="text-right">
              <span className="text-[11px] font-semibold text-slate-600 block font-sans">
                Locked Sites
              </span>
              <span className="text-sm font-bold text-blue-700">
                {lockedMuts.length} / {chain.mutationsAll.length}
              </span>
            </div>
          </div>
        </div>

        {/* Interactive Bio-Topology Domain Map */}
        {segments.length > 0 && (
          <div className="px-5 py-4 border-b border-slate-200/80 bg-gradient-to-b from-slate-50/50 to-white space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-800 inline-flex items-center gap-1.5">
                Domain Topology Map
                <InfoTooltip
                  title="CDR 与 Vernier 拓扑图谱解析"
                  meaning="按序列真实长度等比例呈现框架区（FR1–FR4）、抗原互补决定区（CDR1–CDR3）、Vernier 关键支撑位点（琥珀色标）与您锁定的强制突变位点（钴蓝色标）。"
                  method="提交前直接解析比对文件第 5 行特征符：连续的 ^ 映射为 CDR1/2/3，° 标记 Vernier 位点。点击任意 FR / CDR 色块可高亮聚焦该区段残基。"
                  recommended="点击下方人源化序列中琥珀色高亮差异位点，即可一键锁定或解锁强制回复突变。"
                  formula="Regex: /\^+/g -> CDR1..3 | char === '°' -> Vernier"
                />
                {focusedSegment && (
                  <button
                    type="button"
                    onClick={() => setFocusedRegion(null)}
                    className="ml-1.5 text-xs font-mono font-semibold text-blue-700 hover:text-blue-900 underline cursor-pointer"
                  >
                    Focused: {focusedSegment.label} ({focusedSegment.start}–{focusedSegment.end}) ×
                  </button>
                )}
              </span>
              <span className="font-mono text-xs text-slate-600 tabular-nums">
                Click any FR/CDR segment to spotlight
              </span>
            </div>

            {/* Proportional Interactive Topology Bar */}
            <div className="relative h-9 w-full rounded-lg overflow-hidden flex border border-slate-300/80 bg-slate-50 shadow-inner">
              {segments.map((seg) => {
                const widthPct = ((seg.end - seg.start + 1) / seqLen) * 100;
                const segKey = `${chain.chainType}:${seg.label}`;
                const isFocused = focusedRegion === segKey;
                const tok = seg.isCdr ? getCdrColorToken(chain.chainType, seg.label) : null;
                const frTok = !seg.isCdr ? getFrColorToken(chain.chainType) : null;
                return (
                  <button
                    key={`${seg.label}_${seg.start}`}
                    type="button"
                    style={{
                      width: `${widthPct}%`,
                      ...(tok
                        ? isFocused
                          ? { backgroundColor: tok.hex, color: '#FFFFFF' }
                          : {
                              backgroundColor: tok.bgHex,
                              color: tok.textHex,
                              borderLeft: `1px solid ${tok.borderHex}`,
                              borderRight: `1px solid ${tok.borderHex}`,
                            }
                        : frTok
                          ? isFocused
                            ? { backgroundColor: frTok.hexLight, color: '#FFFFFF' }
                            : {
                                backgroundColor: frTok.bgHex,
                                color: frTok.textHex,
                                borderRight: `1px solid ${frTok.borderHex}`,
                              }
                          : {}),
                    }}
                    onClick={() => setFocusedRegion((prev) => (prev === segKey ? null : segKey))}
                    title={`${seg.label}: ${seg.start}–${seg.end} (${seg.end - seg.start + 1} aa) — click to spotlight`}
                    className={`h-full flex flex-col items-center justify-center leading-none select-none overflow-hidden whitespace-nowrap transition-all cursor-pointer ${
                      seg.isCdr ? 'font-bold hover:opacity-90' : 'font-semibold hover:opacity-90'
                    }`}
                  >
                    {widthPct >= 5.5 && <span className="text-[11px] font-mono">{seg.label}</span>}
                    {widthPct >= 10 && (
                      <span
                        className={`text-[10px] font-mono tabular-nums mt-0.5 ${
                          isFocused ? 'opacity-90' : 'opacity-70'
                        }`}
                      >
                        {seg.start}–{seg.end}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Precision Coordinate & Marker Rail (Vernier + Locked Beacons) */}
            <div className="space-y-1">
              <div className="relative h-3.5 w-full bg-slate-100 rounded-full border border-slate-200">
                {chain.vernierPositions.map((pos) => (
                  <span
                    key={`v_${pos}`}
                    style={{ left: `${((pos - 0.5) / seqLen) * 100}%` }}
                    title={`Vernier structural zone #${pos}`}
                    className="absolute top-1/2 -translate-y-1/2 w-[3.5px] h-2.5 bg-amber-500 -translate-x-1/2 rounded-full"
                  />
                ))}
                {Array.from(lockedPosSet).map((pos) => {
                  const mut = mutByPos.get(pos);
                  return (
                    <span
                      key={`l_${pos}`}
                      style={{ left: `${((pos - 0.5) / seqLen) * 100}%` }}
                      title={`Locked mandatory back-mutation ${chainTag}:${mut?.label || pos}`}
                      className="absolute top-1/2 -translate-y-1/2 w-[6px] h-3.5 bg-gradient-to-b from-blue-600 to-cyan-500 -translate-x-1/2 rounded-full shadow-[0_0_6px_rgba(37,99,235,0.65)] ring-1 ring-white"
                    />
                  );
                })}
              </div>
              <div className="relative h-4 w-full text-[11px] font-mono font-medium text-slate-600 tabular-nums select-none">
                {rulerTicks.map((tick) => {
                  const pct = ((tick - 1) / Math.max(1, seqLen - 1)) * 100;
                  return (
                    <span
                      key={tick}
                      style={{ left: `${pct}%` }}
                      className={`absolute top-0 ${
                        tick === 1
                          ? 'translate-x-0'
                          : tick === seqLen
                            ? '-translate-x-full'
                            : '-translate-x-1/2'
                      }`}
                    >
                      {tick}
                    </span>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Precision 10-aa Block Residue Matrix */}
        <div
          className="px-5 py-5 overflow-x-auto bg-white"
          onMouseLeave={() => setHoveredResidue(null)}
        >
          <div className="space-y-5 min-w-max">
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
                  className="font-mono text-[13.5px] leading-5 select-none pb-4 border-b border-slate-200/70 last:border-b-0 last:pb-0"
                >
                  {/* Ruler + CDR Top Bracket Row */}
                  <div className="flex items-end mb-1.5">
                    <span className="w-[88px] shrink-0 pr-3.5 text-right text-[11.5px] font-mono font-medium text-slate-600 tabular-nums">
                      {rowStart + 1}–{rowEnd}
                    </span>
                    <div className="flex gap-4">
                      {blocks.map((blockPositions, bIdx) => {
                        const blockEndPos = blockPositions[blockPositions.length - 1];
                        return (
                          <div key={bIdx} className="flex flex-col">
                            <div className="flex justify-between text-[10.5px] font-medium text-slate-500 tabular-nums h-3.5 leading-none mb-0.5 px-0.5">
                              <span className="opacity-70">{blockPositions[0]}</span>
                              <span>{blockEndPos}</span>
                            </div>
                            <div className="flex h-4 items-end">
                              {blockPositions.map((pos) => {
                                const cdrTok = cdrPosMap.get(pos);
                                const startMeta = cdrStartMap.get(pos);
                                return (
                                  <span
                                    key={pos}
                                    style={cdrTok ? { borderBottom: `2px solid ${cdrTok.hex}` } : undefined}
                                    className="w-[21px] relative inline-block h-full"
                                  >
                                    {startMeta && (
                                      <span
                                        style={{ color: startMeta.token.textHex }}
                                        className="absolute left-0 bottom-0.5 text-[10px] font-sans font-bold whitespace-nowrap leading-none"
                                      >
                                        {startMeta.name}
                                      </span>
                                    )}
                                  </span>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Track 1: Parental */}
                  <div className="flex items-center">
                    <span className="w-[88px] shrink-0 pr-3.5 text-right text-xs font-sans font-semibold text-slate-600">
                      Parental
                    </span>
                    <div className="flex gap-4">
                      {blocks.map((blockPositions, bIdx) => (
                        <div key={bIdx} className="flex">
                          {blockPositions.map((pos) => {
                            const aa = chain.origSeq[pos - 1] || '-';
                            const cdrTok = cdrPosMap.get(pos);
                            const frTok = getFrColorToken(chain.chainType);
                            const dimmed =
                              focusedSegment !== null &&
                              (pos < focusedSegment.start || pos > focusedSegment.end);
                            return (
                              <span
                                key={pos}
                                style={
                                  cdrTok
                                    ? { backgroundColor: cdrTok.bgHex, color: cdrTok.textHex }
                                    : { backgroundColor: frTok.subtleBgHex, color: frTok.textHex }
                                }
                                className={`w-[21px] h-[24px] inline-flex items-center justify-center transition-opacity ${
                                  dimmed ? 'opacity-25' : ''
                                } ${cdrTok ? 'font-bold' : 'font-medium'}`}
                              >
                                {aa}
                              </span>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Track 2: Diff */}
                  <div className="flex items-center">
                    <span className="w-[88px] shrink-0 pr-3.5 text-right text-xs font-sans font-medium text-slate-500">
                      Diff
                    </span>
                    <div className="flex gap-4">
                      {blocks.map((blockPositions, bIdx) => (
                        <div key={bIdx} className="flex">
                          {blockPositions.map((pos) => {
                            const d = chain.diffLine[pos - 1] || ' ';
                            const cdrTok = cdrPosMap.get(pos);
                            const dimmed =
                              focusedSegment !== null &&
                              (pos < focusedSegment.start || pos > focusedSegment.end);
                            return (
                              <span
                                key={pos}
                                style={cdrTok ? { backgroundColor: `${cdrTok.bgHex}80` } : undefined}
                                className={`w-[21px] h-[18px] inline-flex items-center justify-center text-xs transition-opacity ${
                                  dimmed ? 'opacity-25' : ''
                                } ${
                                  d === '.'
                                    ? 'text-amber-700 font-bold'
                                    : d === '+'
                                      ? 'text-cyan-700 font-bold'
                                      : 'text-slate-300'
                                }`}
                              >
                                {d === ' ' ? '·' : d}
                              </span>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Track 3: Humanized (Interactive Bio-Chips) */}
                  <div className="flex items-center my-0.5">
                    <span className="w-[88px] shrink-0 pr-3.5 text-right text-xs font-sans font-bold text-slate-900">
                      Humanized
                    </span>
                    <div className="flex gap-4">
                      {blocks.map((blockPositions, bIdx) => (
                        <div key={bIdx} className="flex">
                          {blockPositions.map((pos) => {
                            const aa = chain.humSeq[pos - 1] || '-';
                            const origAa = chain.origSeq[pos - 1] || '-';
                            const mut = mutByPos.get(pos);
                            const cdrTok = cdrPosMap.get(pos);
                            const isCdr = Boolean(cdrTok);
                            const isVernier = vernierSet.has(pos);
                            const inModePool = modePool.has(pos);
                            const isLocked = mut
                              ? mandatoryKeySet.has(`${chain.chainType}:${mut.label.toUpperCase()}`)
                              : false;
                            const dimmed =
                              focusedSegment !== null &&
                              (pos < focusedSegment.start || pos > focusedSegment.end);

                            const triggerHover = () =>
                              setHoveredResidue({
                                chainTag,
                                pos,
                                regionLabel: findRegionForPos(pos),
                                origAa,
                                humAa: aa,
                                diffChar: chain.diffLine[pos - 1] || ' ',
                                isVernier,
                                isCdr,
                                mutLabel: mut ? mut.label : null,
                                isLocked,
                                inModePool,
                              });

                            if (mut) {
                              return (
                                <button
                                  key={pos}
                                  type="button"
                                  onMouseEnter={triggerHover}
                                  onFocus={triggerHover}
                                  onClick={() => onToggleMandatorySite(chainTag, mut.label)}
                                  className={`w-[21px] h-[25px] inline-flex items-center justify-center rounded-[5px] transition-all cursor-pointer ${
                                    dimmed ? 'opacity-30' : ''
                                  } ${
                                    isLocked
                                      ? 'bg-gradient-to-b from-blue-600 to-blue-700 text-white font-bold shadow-[0_2px_8px_rgba(37,99,235,0.45)] ring-1 ring-blue-400 scale-[1.03]'
                                      : inModePool
                                        ? 'bg-amber-100/90 text-amber-950 border border-amber-400 hover:bg-blue-50 hover:border-blue-500 hover:text-blue-800 hover:scale-110 font-bold'
                                        : 'bg-slate-100 text-slate-500 hover:bg-slate-200 font-medium'
                                  }`}
                                >
                                  {aa}
                                </button>
                              );
                            }

                            const frTok = getFrColorToken(chain.chainType);
                            return (
                              <span
                                key={pos}
                                onMouseEnter={triggerHover}
                                style={
                                  cdrTok
                                    ? { backgroundColor: cdrTok.bgHex, color: cdrTok.textHex }
                                    : { backgroundColor: frTok.subtleBgHex, color: frTok.textHex }
                                }
                                className={`w-[21px] h-[25px] inline-flex items-center justify-center transition-opacity ${
                                  dimmed ? 'opacity-25' : ''
                                } ${
                                  cdrTok
                                    ? 'font-bold'
                                    : 'font-medium hover:brightness-95 rounded-[4px]'
                                }`}
                              >
                                {aa}
                              </span>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Track 4: Features */}
                  <div className="flex items-center">
                    <span className="w-[88px] shrink-0 pr-3.5 text-right text-xs font-sans font-medium text-slate-500">
                      Feature
                    </span>
                    <div className="flex gap-4">
                      {blocks.map((blockPositions, bIdx) => (
                        <div key={bIdx} className="flex">
                          {blockPositions.map((pos) => {
                            const feat = chain.featLine[pos - 1] || ' ';
                            const isVernier = vernierSet.has(pos);
                            const cdrTok = cdrPosMap.get(pos);
                            const dimmed =
                              focusedSegment !== null &&
                              (pos < focusedSegment.start || pos > focusedSegment.end);
                            return (
                              <span
                                key={pos}
                                style={!isVernier && cdrTok ? { color: cdrTok.hex } : undefined}
                                className={`w-[21px] h-[17px] inline-flex items-center justify-center text-xs transition-opacity ${
                                  dimmed ? 'opacity-25' : ''
                                } ${
                                  isVernier
                                    ? 'text-amber-700 font-bold'
                                    : cdrTok
                                      ? 'font-bold'
                                      : 'text-slate-300'
                                }`}
                              >
                                {feat}
                              </span>
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Live Residue Telemetry Readout Strip */}
        <div className="px-5 py-2.5 bg-slate-50 border-t border-slate-200/85 flex flex-wrap items-center justify-between gap-2 text-xs font-mono tabular-nums min-h-[40px]">
          {activeHover ? (
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-slate-800">
              <span className="inline-flex items-center gap-1.5 text-blue-700 font-bold">
                <Crosshair className="w-3.5 h-3.5" />
                {activeHover.chainTag}:{activeHover.pos}
              </span>
              <span className={activeHover.isCdr ? 'text-rose-700 font-bold' : 'text-slate-700 font-semibold'}>
                {activeHover.regionLabel}
              </span>
              <span>
                Parental <strong className="text-slate-950">{activeHover.origAa}</strong> → Humanized{' '}
                <strong className="text-slate-950">{activeHover.humAa}</strong>
              </span>
              {activeHover.isVernier && <span className="text-amber-800 font-bold">· Vernier °</span>}
              {activeHover.mutLabel && (
                <span className="text-blue-700 font-bold">
                  · {activeHover.mutLabel} ({activeHover.isLocked ? 'Locked — click to unlock' : 'Click to lock'})
                </span>
              )}
            </div>
          ) : (
            <span className="text-slate-600 font-sans">
              Hover any residue for live coordinates, Vernier status, and substitution details · Click amber residues to lock mandatory back-mutations.
            </span>
          )}
        </div>

        {/* Interactive Locked Sites Strip */}
        {lockedMuts.length > 0 && (
          <div className="px-5 py-3 bg-gradient-to-r from-blue-50/75 to-cyan-50/50 border-t border-blue-200/80 flex flex-wrap items-center gap-2">
            <span className="text-xs font-bold text-blue-950 inline-flex items-center gap-1.5">
              <Lock className="w-3.5 h-3.5 text-blue-600" />
              Locked Mandatory Sites:
            </span>
            {lockedMuts.map((m) => (
              <button
                key={m.label}
                type="button"
                onClick={() => onToggleMandatorySite(chainTag, m.label)}
                title="Click to unlock site"
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono font-semibold text-blue-900 bg-white border border-blue-300 hover:border-rose-400 hover:text-rose-700 rounded-md shadow-2xs cursor-pointer transition-colors"
              >
                {chainTag}:{m.label}
                <Unlock className="w-3 h-3 opacity-65" />
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };

  if (!vh && !vl) {
    return (
      <div className="py-8 text-center text-sm text-slate-600">
        Unable to parse alignment blocks — verify standard 5-line VH/VL format.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Compact Unified Legend + Chain Switcher + Precision Row-Width Slider */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 rounded-xl bg-gradient-to-r from-slate-50 via-white to-sky-50/45 border border-slate-200/90">
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs font-medium text-slate-700">
          <span className="inline-flex items-center gap-1.5">
            <span
              className="inline-block w-3 h-3 rounded-[3px] border"
              style={{
                backgroundColor: getFrColorToken('VH').bgHex,
                borderColor: getFrColorToken('VH').hexLight,
              }}
            />
            {antibodyType === 'VHH' ? 'VHH FR' : 'VH FR'}
          </span>
          {antibodyType !== 'VHH' && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="inline-block w-3 h-3 rounded-[3px] border"
                style={{
                  backgroundColor: getFrColorToken('VL').bgHex,
                  borderColor: getFrColorToken('VL').hexLight,
                }}
              />
              VL FR
            </span>
          )}
          <span className="text-slate-300">|</span>
          {(antibodyType === 'VHH'
            ? [CDR_COLOR_MAP.VH_CDR1, CDR_COLOR_MAP.VH_CDR2, CDR_COLOR_MAP.VH_CDR3]
            : Object.values(CDR_COLOR_MAP)
          ).map((tok) => (
            <span key={tok.key} className="inline-flex items-center gap-1 font-mono text-[11px]">
              <span
                className="inline-block w-2.5 h-2.5 rounded-[3px]"
                style={{ backgroundColor: tok.hex }}
              />
              {antibodyType === 'VHH' ? tok.vhhShortLabel : tok.shortLabel}
            </span>
          ))}
          <span className="text-slate-300">|</span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 h-3 rounded-[3px] bg-gradient-to-b from-blue-600 to-blue-700" />
            Locked Site
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block w-3 h-3 rounded-[3px] bg-amber-100 border border-amber-400" />
            Mutable Diff
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="font-mono font-bold text-amber-700 text-sm leading-none">°</span>
            Vernier
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          {vh && vl && (
            <div className="inline-flex p-0.5 bg-slate-100 rounded-lg border border-slate-200 text-xs font-mono">
              {(['ALL', 'VH', 'VL'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setChainView(mode)}
                  className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                    effectiveChainView === mode
                      ? 'bg-white text-blue-700 font-bold shadow-2xs'
                      : 'text-slate-600 hover:text-slate-950 font-medium'
                  }`}
                >
                  {mode === 'ALL' ? 'VH + VL' : mode}
                </button>
              ))}
            </div>
          )}

          {/* Smooth Precision Row-Width Slider Rail (20 aa/row up to Full Single Row) */}
          <div className="flex items-center gap-2.5 px-3 py-1.5 rounded-lg bg-white border border-slate-200/90 shadow-2xs">
            <label
              htmlFor="residue-row-width-slider"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 whitespace-nowrap"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-blue-600" />
              Row Width
            </label>
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">20</span>
              <input
                id="residue-row-width-slider"
                type="range"
                min={20}
                max={sliderMax}
                step={10}
                value={Math.min(rowDensity, sliderMax)}
                onChange={(e) => setRowDensity(Number(e.target.value))}
                aria-label="Residues per row"
                className="tech-slider w-28 sm:w-40"
              />
              <span className="text-[11px] font-mono text-slate-500 tabular-nums">All</span>
            </div>
            <span className="text-xs font-mono font-bold text-blue-700 tabular-nums min-w-[74px] text-right whitespace-nowrap">
              {isSingleRow ? 'Full (1 row)' : `${rowDensity} aa/row`}
            </span>
            <button
              type="button"
              onClick={() => setRowDensity(isSingleRow ? 50 : sliderMax)}
              className={`px-2 py-0.5 rounded-md text-[11px] font-mono font-semibold border transition-colors whitespace-nowrap cursor-pointer ${
                isSingleRow
                  ? 'bg-blue-600 border-blue-600 text-white'
                  : 'bg-slate-50 border-slate-300 text-slate-700 hover:border-blue-400 hover:text-blue-700'
              }`}
              title={isSingleRow ? 'Switch back to 50 aa/row wrapped view' : 'Display entire sequence in one single row'}
            >
              1 Row
            </button>
          </div>
        </div>
      </div>

      {vh && (effectiveChainView === 'ALL' || effectiveChainView === 'VH') && renderChain(vh)}
      {vl && (effectiveChainView === 'ALL' || effectiveChainView === 'VL') && renderChain(vl)}
    </div>
  );
}
