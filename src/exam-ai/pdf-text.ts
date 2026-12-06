import { promises as fs } from 'fs';

type PdfParse = (buffer: Buffer) => Promise<{ text?: string }>;

// pdf-parse is loaded when a file is actually read, not when the server starts, so a bundle that
// cannot find the library breaks this one endpoint instead of every route on the API.
// Its debug entry point reads a test file when the package is loaded directly, so the library
// file is required instead.
function loadPdfParse(): PdfParse {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return require('pdf-parse/lib/pdf-parse.js') as PdfParse;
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
  const parsed = await loadPdfParse()(buffer);
  return tidyText(String(parsed?.text ?? ''));
}

/** Cut the lesson text to what the model can take, and say plainly whether anything was dropped. */
export function capSource(
  text: string,
  max = sourceLimit(),
): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  return { text: text.slice(0, max), truncated: true };
}
