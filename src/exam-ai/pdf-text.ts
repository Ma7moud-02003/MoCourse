import { promises as fs } from 'fs';

type PdfTextItem = { str?: string };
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
// The legacy build is the CommonJS one that runs on Node without a browser worker.
function loadPdfJs(): PdfJs {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return require('pdfjs-dist/legacy/build/pdf.js') as PdfJs;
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

/** The text inside a PDF file. A scan with no text layer comes back empty, which the caller refuses. */
export async function pdfToText(path: string): Promise<string> {
  const buffer = await fs.readFile(path);
  const pdfjs = loadPdfJs();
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
      pages.push(
        content.items.map((item) => (typeof item.str === 'string' ? item.str : '')).join(' '),
      );
      page.cleanup?.();
    }
    return tidyText(pages.join('\n\n'));
  } finally {
    await doc.destroy?.();
  }
}

/** Cut the lesson text to what the model can take, and say plainly whether anything was dropped. */
export function capSource(
  text: string,
  max = sourceLimit(),
): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  return { text: text.slice(0, max), truncated: true };
}
