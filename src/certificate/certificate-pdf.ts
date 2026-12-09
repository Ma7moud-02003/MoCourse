import PDFDocument from 'pdfkit';
import { JAKARTA_EXTRABOLD_BASE64, KUFI_BLACK_BASE64, KUFI_BOLD_BASE64, PLEX_REGULAR_BASE64, PLEX_SEMIBOLD_BASE64 } from './certificate-fonts';
import { ART_PATH, ART_VIEWBOX } from './certificate-art';

export interface CertificatePdfData {
  studentName: string;
  courseTitle: string;
  instructorName?: string;
  certificateNumber: string;
  issuedAt: Date;
  completedAt?: Date | null;
  durationHours?: number | null;
}

const LATIN_RUN = /[A-Za-z0-9](?:[A-Za-z0-9 .\-_/]*[A-Za-z0-9])?/g;

/** Splits a line into runs in logical order: Latin/number runs use the Latin font, everything else the Arabic font. */
export function splitRuns(text: string): { latin: boolean; text: string }[] {
  const runs: { latin: boolean; text: string }[] = [];
  let last = 0;
  for (const m of text.matchAll(LATIN_RUN)) {
    const i = m.index ?? 0;
    if (i > last) runs.push({ latin: false, text: text.slice(last, i) });
    runs.push({ latin: true, text: m[0] });
    last = i + m[0].length;
  }
  if (last < text.length) runs.push({ latin: false, text: text.slice(last) });
  return runs;
}

function formatDate(d?: Date | null): string {
  if (!d) return '';
  const date = new Date(d);
  try {
    return date.toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

// the certificate palette, taken from the certificate page
const PLUM = '#4a1a60';
const PLUM_LIGHT = '#6b2d86';
const PLUM_SOFT = '#8a4aa6';
const MINT = '#2fb58c';
const CREAM = '#f7f0e8';
const LAVENDER = '#f4f0f7';
const INK = '#2a1636';
const MUTED = '#85768f';
const LINE = '#e7dccc';
const WHITE = '#ffffff';

/** the page's two Arabic faces: Kufi for headings and names, Plex for body text */
type Arabic = 'KufiBlack' | 'KufiBold' | 'Plex';
type Latin = 'Plex' | 'PlexBold' | 'Jakarta';

/** Builds the certificate as a landscape A4 PDF and returns its bytes. */
export function buildCertificatePdf(data: CertificatePdfData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 0, info: { Title: 'MoCourse certificate' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    // the same faces the certificate page is set in
    doc.registerFont('KufiBlack', Buffer.from(KUFI_BLACK_BASE64, 'base64'));
    doc.registerFont('KufiBold', Buffer.from(KUFI_BOLD_BASE64, 'base64'));
    doc.registerFont('Plex', Buffer.from(PLEX_REGULAR_BASE64, 'base64'));
    doc.registerFont('PlexBold', Buffer.from(PLEX_SEMIBOLD_BASE64, 'base64'));
    doc.registerFont('Jakarta', Buffer.from(JAKARTA_EXTRABOLD_BASE64, 'base64'));

    const W = doc.page.width;
    const H = doc.page.height;

    // ---- the sheet: text column on the left, illustration panel on the right ----
    const panelW = W * 0.4;
    const panelX = W - panelW;
    const LX = 40;
    const RX = panelX - 40;
    const colW = RX - LX;

    doc.rect(0, 0, W, H).fill(WHITE);
    doc.rect(panelX, 0, panelW, H).fill(CREAM);
    doc.moveTo(panelX, 0).lineTo(panelX, H).lineWidth(1).stroke(LINE);

    // ---- illustration: the progress strip, scaled to the panel and centred in it ----
    {
      const s = Math.min(panelW / ART_VIEWBOX.w, (H * 0.42) / ART_VIEWBOX.h);
      const dw = ART_VIEWBOX.w * s;
      const dh = ART_VIEWBOX.h * s;
      const ox = panelX + (panelW - dw) / 2;
      const oy = (H - dh) / 2;
      doc.save();
      doc.translate(ox - ART_VIEWBOX.x * s, oy - ART_VIEWBOX.y * s).scale(s);
      doc.path(ART_PATH).fill(PLUM);
      doc.restore();
      // the wordmark sits at the foot of the panel, like on the page
      doc
        .font('Jakarta')
        .fontSize(22)
        .fillColor(PLUM)
        .text('MoCourse', panelX, H - 66, { width: panelW, align: 'center', lineBreak: false });
    }

    // ---- RTL text helpers ----
    // pdfkit drops the space between Arabic words, so every word is placed by hand, right to left,
    // with an explicit gap; Latin runs (names, numbers, dates) stay in one piece.
    type Unit = { latin: boolean; text: string; spaceBefore: boolean };
    // one unit per Arabic word and per Latin run, each remembering whether a space came before it,
    // so the layout puts spaces exactly where the text has them
    const unitsOf = (text: string) => {
      const out: Unit[] = [];
      let space = false;
      for (const r of splitRuns(text)) {
        if (r.latin) {
          out.push({ latin: true, text: r.text, spaceBefore: space });
          space = false;
          continue;
        }
        if (/^\s/.test(r.text)) space = true;
        const words = r.text.split(/\s+/).filter(Boolean);
        words.forEach((w, i) => {
          out.push({ latin: !/[\u0600-\u06FF]/.test(w), text: w, spaceBefore: i === 0 ? space : true });
        });
        space = /\s$/.test(r.text);
      }
      return out;
    };
    const GAP = 0.3;

    // the gap stands for a space between Arabic words; two Latin pieces that were already
    // touching in the source (a name and its bracket) stay touching
    const gapAfter = (a: Unit, b: Unit, fs: number) => (b.spaceBefore ? fs * GAP : 0);
    const widthOf = (us: Unit[], fs: number, ar: Arabic, la: Latin) => {
      let sum = us.reduce((acc, u) => acc + doc.font(u.latin ? la : ar).fontSize(fs).widthOfString(u.text), 0);
      for (let i = 1; i < us.length; i++) sum += gapAfter(us[i - 1], us[i], fs);
      return sum;
    };

    const wrap = (us: Unit[], fs: number, maxWidth: number, ar: Arabic, la: Latin) => {
      const lines: Unit[][] = [];
      let cur: Unit[] = [];
      for (const u of us) {
        if (cur.length && widthOf([...cur, u], fs, ar, la) > maxWidth) {
          lines.push(cur);
          cur = [u];
        } else {
          cur = [...cur, u];
        }
      }
      if (cur.length) lines.push(cur);
      // a lone dash or bracket must not dangle at the end of a wrapped line
      for (let i = 0; i < lines.length - 1; i++) {
        while (lines[i].length > 1 && !/[\p{L}\p{N}]/u.test(lines[i][lines[i].length - 1].text)) {
          const moved = lines[i].pop() as Unit;
          lines[i + 1].unshift(moved);
        }
      }
      return lines;
    };

    // one line ending at the column's right edge (Arabic reading order)
    const drawUnits = (us: Unit[], y: number, fs: number, color: string, ar: Arabic, la: Latin, right = RX) => {
      let x = right - widthOf(us, fs, ar, la);
      doc.fillColor(color);
      us.forEach((u, i) => {
        const w = doc.font(u.latin ? la : ar).fontSize(fs).widthOfString(u.text);
        doc.font(u.latin ? la : ar).fontSize(fs).text(u.text, x, y, { lineBreak: false });
        x += w + (i + 1 < us.length ? gapAfter(u, us[i + 1], fs) : 0);
      });
      return y + fs * 1.5;
    };

    // right-aligned paragraph that shrinks to fit, or wraps to the given number of lines
    const para = (
      text: string,
      y: number,
      size: number,
      color: string,
      opts: { ar: Arabic; la: Latin; maxLines?: number; lineHeight?: number },
    ) => {
      const maxLines = opts.maxLines ?? 1;
      const lh = opts.lineHeight ?? 1.5;
      let fs = size;
      let lines = wrap(unitsOf(text), fs, colW, opts.ar, opts.la);
      while (lines.length > maxLines && fs > 9) {
        fs -= 0.5;
        lines = wrap(unitsOf(text), fs, colW, opts.ar, opts.la);
      }
      let cursor = y;
      for (const line of lines.slice(0, maxLines)) {
        drawUnits(line, cursor, fs, color, opts.ar, opts.la);
        cursor += fs * lh;
      }
      return cursor;
    };

    const jakartaLine = (text: string, y: number, size: number, color: string, spacing = 0) =>
      doc
        .font('Jakarta')
        .fontSize(size)
        .fillColor(color)
        .text(text, LX, y, { width: colW, align: 'right', characterSpacing: spacing, lineBreak: false });

    // ---- brand ----
    const logo = 38;
    const logoX = RX - logo;
    const logoY = 34;
    doc.roundedRect(logoX, logoY, logo, logo, 9).fill(PLUM);
    {
      // the open book from the platform logo, drawn inside the tile
      const s = logo / 120;
      doc.save();
      doc.translate(logoX, logoY).scale(s);
      doc.path('M32 18 C26 14 18 13 8 14 L8 48 C18 47 26 48 32 52 Z').fill(WHITE);
      doc.path('M32 18 C38 14 46 13 56 14 L56 48 C46 47 38 48 32 52 Z').fill('#e8dcf0');
      doc
        .moveTo(22, 28)
        .lineTo(17, 34)
        .lineTo(22, 40)
        .moveTo(42, 28)
        .lineTo(47, 34)
        .lineTo(42, 40)
        .moveTo(35, 26)
        .lineTo(29, 42)
        .lineWidth(3.4)
        .lineCap('round')
        .lineJoin('round')
        .stroke(PLUM);
      doc.restore();
    }
    doc
      .font('Jakarta')
      .fontSize(20)
      .fillColor(PLUM)
      .text('MoCourse', LX, logoY + 9, { width: colW - logo - 9, align: 'right', lineBreak: false });

    // ---- heading ----
    jakartaLine('CERTIFICATE OF COMPLETION', 102, 9, MUTED, 3);
    const titleTop = 114;
    const titleSize = 38;
    para('شهادة إتمام', titleTop, titleSize, PLUM, { ar: 'KufiBlack', la: 'Jakarta', lineHeight: 1.45 });
    // the rule hangs a fixed distance under the title's glyphs, at the column's right edge
    const ruleY = titleTop + titleSize * 1.6 + 8;
    doc.rect(RX - 40, ruleY, 40, 3).fill(MINT);

    // ---- the award ----
    let y = ruleY + 22;
    y = para('تُمنح هذه الشهادة إلى', y, 13, MUTED, { ar: 'Plex', la: 'Plex' });
    y = para(data.studentName, y + 2, 26, INK, { ar: 'KufiBold', la: 'PlexBold', maxLines: 2, lineHeight: 1.55 });
    y = para('لإتمامه بنجاح كورس', y + 2, 13, MUTED, { ar: 'Plex', la: 'Plex' });
    y = para(data.courseTitle, y + 3, 18, PLUM, { ar: 'KufiBold', la: 'PlexBold', maxLines: 2, lineHeight: 1.6 });

    // ---- meta: hours, completion date, issue date ----
    const meta: string[] = [];
    if (data.durationHours && data.durationHours > 0) meta.push(data.durationHours + ' ساعة تدريبية');
    if (data.completedAt) meta.push('أُكمل في ' + formatDate(data.completedAt));
    meta.push('صدرت في ' + formatDate(data.issuedAt));
    y = para(meta.join(' · '), y + 5, 12, MUTED, { ar: 'Plex', la: 'Plex', maxLines: 2, lineHeight: 1.55 });

    // ---- verify note with its short rule ----
    const verifyY = y + 14;
    doc.rect(RX - 26, verifyY + 6, 26, 1).fill(LINE);
    para('شهادة موثقة برقم يمكن التحقق منه على المنصة', verifyY, 11, MUTED, { ar: 'Plex', la: 'Plex' });

    // ---- foot: teacher signature, seal, platform ----
    const sealSize = 82;
    const sealCx = LX + colW / 2;
    const sealCy = 452;
    {
      const s = sealSize / 120;
      doc.save();
      doc.translate(sealCx - sealSize / 2, sealCy - sealSize / 2).scale(s);
      doc.circle(60, 60, 57).lineWidth(1.6).stroke(PLUM_LIGHT);
      doc.circle(60, 60, 50).lineWidth(0.9).dash(1.6, { space: 4.4 }).stroke(PLUM_LIGHT).undash();
      doc.circle(60, 60, 44).fill(LAVENDER);
      doc.save();
      doc.translate(36, 30).scale(0.78);
      doc.path('M32 18 C26 14 18 13 8 14 L8 48 C18 47 26 48 32 52 Z').fill(PLUM_LIGHT);
      doc.path('M32 18 C38 14 46 13 56 14 L56 48 C46 47 38 48 32 52 Z').fill(PLUM_SOFT);
      doc
        .moveTo(22, 28)
        .lineTo(17, 34)
        .lineTo(22, 40)
        .moveTo(42, 28)
        .lineTo(47, 34)
        .lineTo(42, 40)
        .moveTo(35, 26)
        .lineTo(29, 42)
        .lineWidth(3)
        .lineCap('round')
        .lineJoin('round')
        .stroke(WHITE);
      doc.restore();
      doc
        .font('Jakarta')
        .fontSize(6.5)
        .fillColor(PLUM_LIGHT)
        .text('MOCOURSE', 0, 87, { width: 120, align: 'center', characterSpacing: 1.3, lineBreak: false });
      doc.restore();
    }

    const sigY = 486;
    const sigHalf = 74;
    // teacher (right): the page sets this in a handwritten face, but that face does not join
    // its letters properly in a PDF, so the name is set in the Kufi face where it stays readable
    doc.moveTo(RX - sigHalf, sigY).lineTo(RX, sigY).lineWidth(1).stroke(LINE);
    if (data.instructorName) {
      drawUnits(unitsOf(data.instructorName), sigY - 33, 17, PLUM, 'KufiBold', 'PlexBold');
    }
    drawUnits(unitsOf('المدرّس'), sigY + 5, 10, MUTED, 'Plex', 'Plex', RX);
    // platform (left)
    doc.moveTo(LX, sigY).lineTo(LX + sigHalf, sigY).lineWidth(1).stroke(LINE);
    doc
      .font('Jakarta')
      .fontSize(14)
      .fillColor(PLUM)
      .text('MoCourse', LX, sigY - 21, { width: sigHalf, align: 'left', lineBreak: false });
    drawUnits(unitsOf('المنصة'), sigY + 5, 10, MUTED, 'Plex', 'Plex', LX + sigHalf);

    // ---- certificate number ----
    para('رقم الشهادة: ' + data.certificateNumber, 534, 11, MUTED, { ar: 'Plex', la: 'Plex' });

    doc.end();
  });
}
