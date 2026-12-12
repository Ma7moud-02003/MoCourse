import { promises as fs } from 'fs';

type PdfTextItem = { str?: string; transform?: number[]; width?: number; height?: number };
type PdfPage = {
  getTextContent: () => Promise<{ items: PdfTextItem[] }>;
  cleanup?: () => void;
};
type PdfDocument = {
  numPages: number;
  getPage: (n: number) => Promise<PdfPage>;
  destroy?: () => Promise<void>;
};
type PdfJs = {
  getDocument: (opts: Record<string, unknown>) => { promise: Promise<PdfDocument> };
};

// pdf.js is loaded when a file is actually read, not when the server starts, so a bundle that
// cannot find the library breaks this one endpoint instead of every route on the API.
// The legacy build runs on Node without a browser worker, and since pdfjs-dist 6 it ships only
// as an ES module. Two things have to be dodged to load it from this CommonJS build: TypeScript
// rewrites a plain import() into require(), and Vercel's function runtime refuses require() of an
// ES module (ERR_REQUIRE_ESM) even on Node 26. Going through new Function keeps a real dynamic
// import() in the compiled file. The module loader caches it, so this is cheap after the first read.
// eslint-disable-next-line @typescript-eslint/no-implied-eval
const importEsm = new Function('m', 'return import(m)') as (m: string) => Promise<PdfJs>;

async function loadPdfJs(): Promise<PdfJs> {
  return importEsm('pdfjs-dist/legacy/build/pdf.mjs');
}

// How much lesson text is sent to the model. Long enough for a full lesson, small enough that a
// whole book cannot blow up the request (or the bill). Read per call so an env change applies
// without a restart.
export const DEFAULT_MAX_SOURCE_CHARS = 12000;
export function sourceLimit(): number {
  const n = Number(process.env.EXAM_AI_MAX_SOURCE_CHARS);
  return Number.isSafeInteger(n) && n > 0 ? n : DEFAULT_MAX_SOURCE_CHARS;
}

/** Collapse the ragged whitespace a PDF extraction leaves behind, so the prompt reads like prose. */
export function tidyText(raw: string): string {
  return (
    String(raw ?? '')
      .replace(/\r/g, '')
      // PDF extraction leaves control marks behind (record separators, stray form feeds).
      .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
      .replace(/[ \t\u00a0]+/g, ' ')
      .replace(/ ?\n ?/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  );
}

async function readPdfPages(path: string): Promise<string[]> {
  const buffer = await fs.readFile(path);
  const pdfjs = await loadPdfJs();
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(buffer),
    // A serverless function has no fonts and no browser: keep pdf.js to plain text extraction.
    useSystemFonts: true,
    disableFontFace: true,
    isEvalSupported: false,
  }).promise;
  try {
    const pages: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      pages.push(fixArabic(linesFromItems(content.items)));
      page.cleanup?.();
    }
    return pages;
  } finally {
    await doc.destroy?.();
  }
}

/**
 * The text inside a PDF file, or only the given pages (1-based). A scan with no text layer comes
 * back empty, which the caller refuses.
 */
export async function pdfToText(path: string, only?: number[]): Promise<string> {
  const pages = await readPdfPages(path);
  const wanted = only ? only.map((n) => pages[n - 1] ?? '') : pages;
  return tidyText(wanted.join('\n\n'));
}

/** "2-7" or "1,3-5" turned into page numbers, checked against how many pages the file has. */
export function parsePages(spec: string, total: number): number[] {
  const out = new Set<number>();
  for (const part of String(spec).split(/[,،\s]+/).filter(Boolean)) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part);
    if (!m) throw new Error('bad page range');
    const from = Number(m[1]);
    const to = m[2] ? Number(m[2]) : from;
    if (from < 1 || to < from || to > total) throw new Error('page out of range');
    for (let n = from; n <= to; n++) out.add(n);
  }
  if (!out.size) throw new Error('no pages');
  return [...out].sort((x, y) => x - y);
}

export interface PdfSection {
  title: string;
  from: number;
  to: number;
}

/**
 * Where the lessons are. Books and slide decks repeat the lesson title at the top of each page, so
 * consecutive pages with the same first line are one section. A file with no such pattern comes
 * back as one section covering every page.
 */
export function outlineFromPages(pages: string[]): PdfSection[] {
  const first = (t: string) => (t.split('\n').find((l) => l.trim().length > 2) ?? '').trim().slice(0, 80);
  const sections: PdfSection[] = [];
  pages.forEach((text, i) => {
    const title = first(text);
    const last = sections[sections.length - 1];
    if (last && last.title === title) last.to = i + 1;
    else sections.push({ title, from: i + 1, to: i + 1 });
  });
  // Every page has its own first line: that is not a lesson title, so offer the whole file.
  if (sections.length > Math.max(3, pages.length / 2)) {
    return [{ title: '', from: 1, to: pages.length }];
  }
  return sections;
}

/** The page count and the sections of a PDF, for the teacher to pick from. */
export async function pdfOutline(path: string): Promise<{ pages: number; sections: PdfSection[] }> {
  const pages = await readPdfPages(path);
  return { pages: pages.length, sections: outlineFromPages(pages) };
}

/** Cut the lesson text to what the model can take, and say plainly whether anything was dropped. */
export function capSource(
  text: string,
  max = sourceLimit(),
): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  return { text: text.slice(0, max), truncated: true };
}

/** Fold Arabic presentation forms (the shaped letters some PDFs store) back to plain letters. */
export function normalizeArabic(text: string): string {
  return String(text ?? '').normalize('NFKC');
}

export interface TextQuality {
  readable: boolean;
  reason?: 'empty' | 'broken_letters' | 'too_few_words';
  letters: number;
  singleLetterShare: number;
}

// Is this text a lesson a model can read, or the broken letters a bad extraction leaves behind
// ("ب ي و ل ت ا ا ق ي ب ط ت")? Real prose is mostly words of 2+ letters; a broken extraction is
// mostly single letters or symbols. Checked before any question is written, so a broken file is
// refused with a clear message instead of turning into a nonsense exam.
export function assessText(text: string): TextQuality {
  const tokens = text.split(/\s+/).filter(Boolean);
  const letterTokens = tokens.filter((t) => /\p{L}/u.test(t));
  const letters = (text.match(/\p{L}/gu) ?? []).length;
  if (letters < 10 || letterTokens.length < 3) {
    return { readable: false, reason: letters ? 'too_few_words' : 'empty', letters, singleLetterShare: 0 };
  }
  const single = letterTokens.filter((t) => (t.match(/\p{L}/gu) ?? []).length === 1).length;
  const share = single / letterTokens.length;
  // Real Arabic and English both have some one-letter words (و, a), but never a third of them.
  if (share > 0.3) {
    return { readable: false, reason: 'broken_letters', letters, singleLetterShare: share };
  }
  return { readable: true, letters, singleLetterShare: share };
}

/** Cut a long lesson into pieces of about `size` characters, breaking at a line or sentence end. */
export function splitSource(text: string, size = sourceLimit()): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > size) {
    const window = rest.slice(0, size);
    const cut = Math.max(
      window.lastIndexOf('\n'),
      window.lastIndexOf('. '),
      window.lastIndexOf('؟'),
      window.lastIndexOf('. '),
    );
    const at = cut > size * 0.6 ? cut + 1 : size;
    parts.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

// How many pieces of a long lesson are used, so one huge file cannot burn the day's free allowance.
export function maxChunks(): number {
  const n = Number(process.env.EXAM_AI_MAX_CHUNKS);
  return Number.isSafeInteger(n) && n > 0 ? n : 6;
}

const ARABIC = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

/**
 * Put the pieces of a page back into lines of words. Some PDFs store every letter as its own piece,
 * in drawing order, so joining the pieces with spaces gives "د د ه ي" instead of words. Here the
 * pieces are grouped by their height on the page, ordered by position (right to left for Arabic),
 * and a space is added only where there is a real gap.
 */
export function linesFromItems(items: PdfTextItem[]): string {
  type Piece = { str: string; x: number; w: number; y: number; h: number };
  const pieces: Piece[] = [];
  for (const it of items) {
    const str = typeof it.str === 'string' ? it.str : '';
    if (!str || !it.transform) continue;
    pieces.push({
      str,
      x: it.transform[4],
      w: it.width ?? 0,
      y: it.transform[5],
      h: Math.abs(it.transform[3]) || it.height || 10,
    });
  }
  // Lines: pieces whose baselines are within a third of a text height of each other.
  pieces.sort((p, q) => q.y - p.y);
  const lines: Piece[][] = [];
  for (const p of pieces) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line[0].y - p.y) < p.h / 3) line.push(p);
    else lines.push([p]);
  }
  return lines
    .map((line) => {
      const rtl = ARABIC.test(line.map((p) => p.str).join(''));
      line.sort((p, q) => (rtl ? q.x - p.x : p.x - q.x));
      let out = '';
      let prev: Piece | undefined;
      for (const p of line) {
        if (prev) {
          const gap = rtl ? prev.x - (p.x + p.w) : p.x - (prev.x + prev.w);
          if (gap > p.h * 0.28 && !out.endsWith(' ') && !p.str.startsWith(' ')) out += ' ';
        }
        out += p.str;
        prev = p;
      }
      return out;
    })
    .join('\n');
}

/**
 * Clean extracted Arabic: fold presentation forms, drop direction marks, and undo the swapped
 * lam-alef ("االستجابة" for "الاستجابة", "األنشطة" for "الأنشطة") where it cannot be a real word.
 */
export function fixArabic(text: string): string {
  return normalizeArabic(text)
    // a mark that sits on a letter must touch it
    .replace(/\s+(?=[\u064B-\u0652\u0670])/g, '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    // "االستجابة" is "الاستجابة": the lam-alef ligature comes out as alef then lam, after the article.
    .replace(/اال/g, 'الا')
    // A lone "ال" is a "لا" (no); the article never stands alone.
    .replace(/(^|\s)ال(?=\s|$)/g, '$1لا')
    .replace(/ا([أإآ])ل/g, 'ال$1');
}
