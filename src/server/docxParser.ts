import crypto from 'crypto';
import JSZip from 'jszip';

interface CachedWordMedia {
  buffer: Buffer;
  mime: string;
}

const MAX_WORD_MEDIA_CACHE = 120;
const wordMediaCache = new Map<string, CachedWordMedia>();

function putWordMediaAsset(buffer: Buffer, mime: string): string {
  const key = crypto.createHash('sha256').update(buffer).digest('hex').slice(0, 24);
  if (wordMediaCache.has(key)) {
    // Refresh LRU order
    const existing = wordMediaCache.get(key)!;
    wordMediaCache.delete(key);
    wordMediaCache.set(key, existing);
    return key;
  }
  if (wordMediaCache.size >= MAX_WORD_MEDIA_CACHE) {
    const oldestKey = wordMediaCache.keys().next().value;
    if (oldestKey) wordMediaCache.delete(oldestKey);
  }
  wordMediaCache.set(key, { buffer, mime });
  return key;
}

export function getWordMediaAsset(key: string): CachedWordMedia | undefined {
  if (!/^[a-f0-9]{16,32}$/.test(key)) return undefined;
  const hit = wordMediaCache.get(key);
  if (!hit) return undefined;
  wordMediaCache.delete(key);
  wordMediaCache.set(key, hit);
  return hit;
}

export interface DocxRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  color?: string; // validated #RRGGBB
  bgColor?: string; // validated #RRGGBB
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
  src: string; // validated data:image/...;base64,...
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

export interface DocxOutlineItem {
  id: string;
  title: string;
  level: 0 | 1 | 2 | 3;
}

export interface WordPreviewDocument {
  fileName: string;
  fileSizeBytes?: number;
  outline: DocxOutlineItem[];
  blocks: DocxBlock[];
  stats: {
    headings: number;
    tables: number;
    images: number;
    paragraphs: number;
  };
}

const HIGHLIGHT_COLOR_MAP: Record<string, string> = {
  yellow: '#FEF08A',
  green: '#BBF7D0',
  cyan: '#A5F3FC',
  magenta: '#F5D0FE',
  blue: '#BFDBFE',
  red: '#FECACA',
  darkBlue: '#DBEAFE',
  darkCyan: '#CFFAFE',
  darkGreen: '#DCFCE7',
  darkMagenta: '#FAE8FF',
  darkRed: '#FEE2E2',
  darkYellow: '#FEF3C7',
  lightGray: '#E2E8F0',
  darkGray: '#CBD5E1',
};

function sanitizeHexColor(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw.trim().replace(/^#/, '');
  if (!/^[0-9A-Fa-f]{6}$/.test(cleaned)) return undefined;
  if (cleaned.toUpperCase() === 'AUTO') return undefined;
  return `#${cleaned.toUpperCase()}`;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9A-Fa-f]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&');
}

function getAttr(tag: string, attrName: string): string | undefined {
  const re = new RegExp(`(?:\\s|^)${attrName}=["']([^"']*)["']`);
  const m = tag.match(re);
  return m ? decodeXmlEntities(m[1]) : undefined;
}

/**
 * Splits top-level XML child elements inside a container string without requiring
 * external DOM libraries. Properly handles nested tags of the same name (e.g. w:tbl).
 */
function extractTopLevelBlocks(bodyXml: string): Array<{ tag: 'w:p' | 'w:tbl'; xml: string }> {
  const results: Array<{ tag: 'w:p' | 'w:tbl'; xml: string }> = [];
  let idx = 0;
  const len = bodyXml.length;

  while (idx < len) {
    const nextP = bodyXml.indexOf('<w:p', idx);
    const nextTbl = bodyXml.indexOf('<w:tbl', idx);

    let start = -1;
    let tag: 'w:p' | 'w:tbl' | null = null;

    if (nextP !== -1 && (nextTbl === -1 || nextP < nextTbl)) {
      const charAfter = bodyXml[nextP + 4];
      if (charAfter === ' ' || charAfter === '>' || charAfter === '/') {
        start = nextP;
        tag = 'w:p';
      } else {
        idx = nextP + 4;
        continue;
      }
    } else if (nextTbl !== -1) {
      const charAfter = bodyXml[nextTbl + 6];
      if (charAfter === ' ' || charAfter === '>' || charAfter === '/') {
        start = nextTbl;
        tag = 'w:tbl';
      } else {
        idx = nextTbl + 6;
        continue;
      }
    } else {
      break;
    }

    if (!tag || start === -1) break;

    const openToken = `<${tag}`;
    const closeToken = `</${tag}>`;

    // Check self-closing
    const firstGt = bodyXml.indexOf('>', start);
    if (firstGt === -1) break;
    if (bodyXml[firstGt - 1] === '/') {
      results.push({ tag, xml: bodyXml.slice(start, firstGt + 1) });
      idx = firstGt + 1;
      continue;
    }

    // Track nesting depth for this tag
    let depth = 1;
    let cursor = firstGt + 1;
    while (depth > 0 && cursor < len) {
      const nextOpen = bodyXml.indexOf(openToken, cursor);
      const nextClose = bodyXml.indexOf(closeToken, cursor);
      if (nextClose === -1) {
        cursor = len;
        break;
      }
      if (nextOpen !== -1 && nextOpen < nextClose) {
        const afterOpen = bodyXml[nextOpen + openToken.length];
        if (afterOpen === ' ' || afterOpen === '>' || afterOpen === '/') {
          const openEnd = bodyXml.indexOf('>', nextOpen);
          if (openEnd !== -1 && bodyXml[openEnd - 1] !== '/') {
            depth += 1;
          }
          cursor = openEnd !== -1 ? openEnd + 1 : nextOpen + openToken.length;
        } else {
          cursor = nextOpen + openToken.length;
        }
      } else {
        depth -= 1;
        cursor = nextClose + closeToken.length;
      }
    }

    results.push({ tag, xml: bodyXml.slice(start, cursor) });
    idx = cursor;
  }

  return results;
}

function extractElementsByTag(xml: string, tagName: string): string[] {
  const results: string[] = [];
  const openToken = `<${tagName}`;
  const closeToken = `</${tagName}>`;
  let idx = 0;
  const len = xml.length;

  while (idx < len) {
    const start = xml.indexOf(openToken, idx);
    if (start === -1) break;
    const after = xml[start + openToken.length];
    if (after !== ' ' && after !== '>' && after !== '/') {
      idx = start + openToken.length;
      continue;
    }
    const firstGt = xml.indexOf('>', start);
    if (firstGt === -1) break;
    if (xml[firstGt - 1] === '/') {
      results.push(xml.slice(start, firstGt + 1));
      idx = firstGt + 1;
      continue;
    }

    let depth = 1;
    let cursor = firstGt + 1;
    while (depth > 0 && cursor < len) {
      const nextOpen = xml.indexOf(openToken, cursor);
      const nextClose = xml.indexOf(closeToken, cursor);
      if (nextClose === -1) {
        cursor = len;
        break;
      }
      if (nextOpen !== -1 && nextOpen < nextClose) {
        const a2 = xml[nextOpen + openToken.length];
        if (a2 === ' ' || a2 === '>' || a2 === '/') {
          const oe = xml.indexOf('>', nextOpen);
          if (oe !== -1 && xml[oe - 1] !== '/') depth += 1;
          cursor = oe !== -1 ? oe + 1 : nextOpen + openToken.length;
        } else {
          cursor = nextOpen + openToken.length;
        }
      } else {
        depth -= 1;
        cursor = nextClose + closeToken.length;
      }
    }
    results.push(xml.slice(start, cursor));
    idx = cursor;
  }

  return results;
}

function parseRunsFromParagraph(
  pXml: string,
  relImageMap: Map<string, string>
): {
  runs: DocxRun[];
  imageEmbeds: string[];
  headingLevel?: 0 | 1 | 2 | 3 | 4;
  align?: 'left' | 'center' | 'right';
} {
  const runs: DocxRun[] = [];
  const imageEmbeds: string[] = [];

  // Paragraph properties
  let headingLevel: 0 | 1 | 2 | 3 | 4 | undefined;
  let align: 'left' | 'center' | 'right' | undefined;
  const pPrMatch = pXml.match(/<w:pPr\b[^>]*>([\s\S]*?)<\/w:pPr>/);
  if (pPrMatch) {
    const pPr = pPrMatch[1];
    const styleMatch = pPr.match(/<w:pStyle\b[^>]*\/>/);
    if (styleMatch) {
      const styleVal = (getAttr(styleMatch[0], 'w:val') || '').toLowerCase();
      if (styleVal.includes('title')) headingLevel = 0;
      else if (styleVal === 'heading1' || styleVal === '1') headingLevel = 1;
      else if (styleVal === 'heading2' || styleVal === '2') headingLevel = 2;
      else if (styleVal === 'heading3' || styleVal === '3') headingLevel = 3;
      else if (styleVal === 'heading4' || styleVal === '4') headingLevel = 4;
    }
    const jcMatch = pPr.match(/<w:jc\b[^>]*\/>/);
    if (jcMatch) {
      const val = getAttr(jcMatch[0], 'w:val');
      if (val === 'center' || val === 'right' || val === 'left') align = val;
    }
  }

  // Check for embedded images anywhere inside this paragraph (a:blip r:embed="rIdX")
  const blipRegex = /<a:blip\b[^>]*r:embed=["']([^"']+)["'][^>]*>/g;
  let blipMatch: RegExpExecArray | null;
  while ((blipMatch = blipRegex.exec(pXml)) !== null) {
    const rId = blipMatch[1];
    const imgSrc = relImageMap.get(rId);
    if (imgSrc) imageEmbeds.push(imgSrc);
  }

  const runXmls = extractElementsByTag(pXml, 'w:r');
  for (const rXml of runXmls) {
    const rPrMatch = rXml.match(/<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/);
    const rPr = rPrMatch ? rPrMatch[1] : '';

    let bold = false;
    if (/<w:b\b[^>]*\/>/.test(rPr) || /<w:b\b[^>]*>/.test(rPr)) {
      const bTag = rPr.match(/<w:b\b[^>]*>/);
      const bVal = bTag ? getAttr(bTag[0], 'w:val') : undefined;
      bold = bVal !== '0' && bVal !== 'false';
    }

    let italic = false;
    if (/<w:i\b[^>]*\/>/.test(rPr) || /<w:i\b[^>]*>/.test(rPr)) {
      const iTag = rPr.match(/<w:i\b[^>]*>/);
      const iVal = iTag ? getAttr(iTag[0], 'w:val') : undefined;
      italic = iVal !== '0' && iVal !== 'false';
    }

    let color: string | undefined;
    const colorTag = rPr.match(/<w:color\b[^>]*\/>/);
    if (colorTag) {
      color = sanitizeHexColor(getAttr(colorTag[0], 'w:val'));
    }

    let bgColor: string | undefined;
    const hlTag = rPr.match(/<w:highlight\b[^>]*\/>/);
    if (hlTag) {
      const hlVal = getAttr(hlTag[0], 'w:val') || '';
      bgColor = HIGHLIGHT_COLOR_MAP[hlVal] || sanitizeHexColor(hlVal);
    }
    if (!bgColor) {
      const shdTag = rPr.match(/<w:shd\b[^>]*\/>/);
      if (shdTag) {
        const fill = getAttr(shdTag[0], 'w:fill');
        if (fill && fill.toUpperCase() !== 'FFFFFF' && fill.toUpperCase() !== 'AUTO') {
          bgColor = sanitizeHexColor(fill);
        }
      }
    }

    let isMono = false;
    const fontsTag = rPr.match(/<w:rFonts\b[^>]*\/>/);
    if (fontsTag) {
      const fontName = (
        getAttr(fontsTag[0], 'w:ascii') ||
        getAttr(fontsTag[0], 'w:hAnsi') ||
        ''
      ).toLowerCase();
      if (
        fontName.includes('courier') ||
        fontName.includes('consolas') ||
        fontName.includes('mono') ||
        fontName.includes('menlo')
      ) {
        isMono = true;
      }
    }

    let fontSizePt: number | undefined;
    const szTag = rPr.match(/<w:sz\b[^>]*\/>/);
    if (szTag) {
      const halfPts = Number(getAttr(szTag[0], 'w:val'));
      if (Number.isFinite(halfPts) && halfPts > 0) {
        fontSizePt = halfPts / 2;
      }
    }

    // Collect text tokens (w:t, w:tab, w:br) in exact order
    const tokenRe = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>/g;
    let tok: RegExpExecArray | null;
    let runText = '';
    while ((tok = tokenRe.exec(rXml)) !== null) {
      if (tok[0].startsWith('<w:tab')) {
        runText += '    ';
      } else if (tok[0].startsWith('<w:br')) {
        runText += '\n';
      } else {
        runText += decodeXmlEntities(tok[1] || '');
      }
    }

    if (runText.length > 0) {
      // Merge with previous run if identical styling
      const prev = runs[runs.length - 1];
      if (
        prev &&
        Boolean(prev.bold) === bold &&
        Boolean(prev.italic) === italic &&
        prev.color === color &&
        prev.bgColor === bgColor &&
        Boolean(prev.isMono) === isMono &&
        prev.fontSizePt === fontSizePt
      ) {
        prev.text += runText;
      } else {
        runs.push({
          text: runText,
          ...(bold ? { bold: true } : {}),
          ...(italic ? { italic: true } : {}),
          ...(color ? { color } : {}),
          ...(bgColor ? { bgColor } : {}),
          ...(isMono ? { isMono: true } : {}),
          ...(fontSizePt ? { fontSizePt } : {}),
        });
      }
    }
  }

  return { runs, imageEmbeds, headingLevel, align };
}

function parseTable(tblXml: string, relImageMap: Map<string, string>): DocxTableBlock {
  const rows: DocxTableCell[][] = [];
  const trXmls = extractElementsByTag(tblXml, 'w:tr');
  for (const trXml of trXmls) {
    const cells: DocxTableCell[] = [];
    const tcXmls = extractElementsByTag(trXml, 'w:tc');
    for (const tcXml of tcXmls) {
      let bgColor: string | undefined;
      const tcPrMatch = tcXml.match(/<w:tcPr\b[^>]*>([\s\S]*?)<\/w:tcPr>/);
      if (tcPrMatch) {
        const shdTag = tcPrMatch[1].match(/<w:shd\b[^>]*\/>/);
        if (shdTag) {
          const fill = getAttr(shdTag[0], 'w:fill');
          if (fill && fill.toUpperCase() !== 'AUTO' && fill.toUpperCase() !== 'FFFFFF') {
            bgColor = sanitizeHexColor(fill);
          }
        }
      }

      const pXmls = extractElementsByTag(tcXml, 'w:p');
      const paragraphs: DocxTableCell['paragraphs'] = [];
      for (const pXml of pXmls) {
        const parsed = parseRunsFromParagraph(pXml, relImageMap);
        if (parsed.runs.length > 0) {
          paragraphs.push({ runs: parsed.runs, align: parsed.align });
        }
      }
      cells.push({ bgColor, paragraphs });
    }
    if (cells.length > 0) rows.push(cells);
  }
  return { type: 'table', rows };
}

export async function parseDocxBuffer(
  buffer: Buffer,
  fileName: string
): Promise<WordPreviewDocument> {
  const zip = await JSZip.loadAsync(buffer);
  const docEntry = zip.file('word/document.xml');
  if (!docEntry) {
    throw new Error('Invalid .docx file: missing word/document.xml');
  }
  const docXml = await docEntry.async('text');

  // Resolve embedded image relationships -> validated base64 data URIs
  const relImageMap = new Map<string, string>();
  const relsEntry = zip.file('word/_rels/document.xml.rels');
  if (relsEntry) {
    const relsXml = await relsEntry.async('text');
    const relRe = /<Relationship\b[^>]*>/g;
    let m: RegExpExecArray | null;
    while ((m = relRe.exec(relsXml)) !== null) {
      const tag = m[0];
      const id = getAttr(tag, 'Id');
      const target = getAttr(tag, 'Target');
      const type = getAttr(tag, 'Type') || '';
      if (!id || !target || !type.includes('/image')) continue;
      // Confine strictly to word/media/
      const normalized = target.replace(/^\/+/, '').replace(/^\.\.\//, '');
      const zipPath = normalized.startsWith('word/') ? normalized : `word/${normalized}`;
      if (!zipPath.startsWith('word/media/') || zipPath.includes('..')) continue;
      const mediaFile = zip.file(zipPath);
      if (!mediaFile) continue;

      const lower = zipPath.toLowerCase();
      let mime = '';
      if (lower.endsWith('.png')) mime = 'image/png';
      else if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) mime = 'image/jpeg';
      else if (lower.endsWith('.gif')) mime = 'image/gif';
      else if (lower.endsWith('.webp')) mime = 'image/webp';
      else continue;

      const imgBuf = await mediaFile.async('nodebuffer');
      const mediaKey = putWordMediaAsset(imgBuf, mime);
      relImageMap.set(id, `/api/word-media/${mediaKey}`);
    }
  }

  const bodyMatch = docXml.match(/<w:body\b[^>]*>([\s\S]*)<\/w:body>/);
  const bodyXml = bodyMatch ? bodyMatch[1] : docXml;
  const rawBlocks = extractTopLevelBlocks(bodyXml);

  const blocks: DocxBlock[] = [];
  const outline: DocxOutlineItem[] = [];
  let headingCounter = 0;
  let imageCounter = 0;
  let tableCounter = 0;
  let paragraphCounter = 0;

  for (const raw of rawBlocks) {
    if (raw.tag === 'w:tbl') {
      const tbl = parseTable(raw.xml, relImageMap);
      if (tbl.rows.length > 0) {
        blocks.push(tbl);
        tableCounter += 1;
      }
      continue;
    }

    const parsed = parseRunsFromParagraph(raw.xml, relImageMap);

    // Emit embedded images first if present
    for (const src of parsed.imageEmbeds) {
      imageCounter += 1;
      blocks.push({
        type: 'image',
        src,
        alt: `Report Figure ${imageCounter}`,
      });
    }

    const plainText = parsed.runs.map((r) => r.text).join('').trim();
    if (!plainText) continue;

    // Heuristic heading detection if script 18 used styled bold paragraphs without Heading1..4
    let level = parsed.headingLevel;
    const firstRun = parsed.runs[0];
    const maxPt = Math.max(0, ...parsed.runs.map((r) => r.fontSizePt || 0));

    if (level === 1 && maxPt >= 18 && parsed.align === 'center') {
      level = 0;
    } else if (level === undefined) {
      if (firstRun?.bold && maxPt >= 18) {
        level = 0;
      } else if (
        firstRun?.bold &&
        (maxPt >= 14 || /^[一二三四五六七八九十]+、/.test(plainText))
      ) {
        level = 1;
      } else if (
        firstRun?.bold &&
        (maxPt >= 12 || /^\d+\.\s+/.test(plainText))
      ) {
        level = 2;
      } else if (
        firstRun?.bold &&
        (/^(变体\s*\d+|人源基线|Variant\s+\d+|Baseline)\s*[:：]/i.test(plainText))
      ) {
        level = 3;
      } else if (
        /^\[(VH|VL|VHH)\s+Chain\b/i.test(plainText) ||
        /^>[A-Za-z0-9_.-]+/.test(plainText)
      ) {
        level = 4;
      }
    }

    const isCodeLike =
      parsed.runs.some((r) => r.isMono) ||
      /^(Murine|Humanized|Variant|VH|VL|Match)\s*:/i.test(plainText) ||
      plainText.includes(' | ');

    let id: string | undefined;
    if (level === 0 || level === 1 || level === 2 || level === 3) {
      headingCounter += 1;
      id = `docx-sec-${headingCounter}`;
      outline.push({
        id,
        title: plainText.slice(0, 90),
        level,
      });
    }

    paragraphCounter += 1;
    blocks.push({
      type: 'paragraph',
      id,
      headingLevel: level,
      align: parsed.align,
      isCodeLike,
      runs: parsed.runs,
    });
  }

  return {
    fileName,
    fileSizeBytes: buffer.length,
    outline,
    blocks,
    stats: {
      headings: headingCounter,
      tables: tableCounter,
      images: imageCounter,
      paragraphs: paragraphCounter,
    },
  };
}
