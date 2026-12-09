import PDFDocument from 'pdfkit';
import { AREF_BASE64, NASKH_BASE64, SANS_BASE64 } from './arabic-font';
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

/** Builds the certificate as a landscape A4 PDF and returns its bytes. */
export function buildCertificatePdf(data: CertificatePdfData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 0, info: { Title: 'MoCourse certificate' } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    doc.registerFont('Naskh', Buffer.from(NASKH_BASE64, 'base64'));
    doc.registerFont('Sans', Buffer.from(SANS_BASE64, 'base64'));
    doc.registerFont('Aref', Buffer.from(AREF_BASE64, 'base64'));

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
        .font('Sans')
        .fontSize(22)
        .fillColor(PLUM)
        .text('MoCourse', panelX, H - 66, { width: panelW, align: 'center', lineBreak: false });
    }

    // ---- RTL text helpers: units go right to left, Latin runs stay in one piece ----
    const unitsOf = (text: string) =>
      splitRuns(text).flatMap((r) =>
        r.latin
          ? [{ latin: true, text: r.text }]
          : r.text
              .split(/\s+/)
              .filter(Boolean)
              .map((t) => ({ latin: !/[\u0600-\u06FF]/.test(t), text: t })),
      );
    const GAP = 0.3;
    const fontOf = (latin: boolean) => (latin ? 'Sans' : 'Naskh');
    const measure = (u: { latin: boolean; text: string }, fs: number) => doc.font(fontOf(u.latin)).fontSize(fs).widthOfString(u.text);
    const widthOf = (us: { latin: boolean; text: string }[], fs: number) =>
      us.reduce((sum, u) => sum + measure(u, fs), 0) + Math.max(0, us.length - 1) * fs * GAP;

    const wrap = (us: { latin: boolean; text: string }[], fs: number, maxWidth: number) => {
      const lines: { latin: boolean; text: string }[][] = [];
      let cur: { latin: boolean; text: string }[] = [];
      for (const u of us) {
        if (cur.length && widthOf([...cur, u], fs) > maxWidth) {
          lines.push(cur);
          cur = [u];
        } else {
          cur = [...cur, u];
        }
      }
      if (cur.length) lines.push(cur);
      return lines;
    };

    // draws one line ending at the column's right edge (Arabic reading order)
    const drawUnits = (us: { latin: boolean; text: string }[], y: number, fs: number, color: string, right = RX) => {
      let x = right - widthOf(us, fs);
      doc.fillColor(color);
      for (const u of us) {
        const w = measure(u, fs);
        doc.font(fontOf(u.latin)).fontSize(fs).text(u.text, x, y, { lineBreak: false });
        x += w + fs * GAP;
      }
      return y + fs * 1.5;
    };

    // right-aligned block that shrinks to fit one line, or wraps to the given number of lines
    const para = (
      text: string,
      y: number,
      size: number,
      color: string,
      opts: { maxLines?: number; lineHeight?: number; font?: 'Naskh' | 'Aref' } = {},
    ) => {
      const maxLines = opts.maxLines ?? 1;
      const lh = opts.lineHeight ?? 1.5;
      let fs = size;
      let lines = wrap(unitsOf(text), fs, colW);
      while (lines.length > maxLines && fs > 9) {
        fs -= 0.5;
        lines = wrap(unitsOf(text), fs, colW);
      }
      let cursor = y;
      for (const line of lines.slice(0, maxLines)) {
        if (opts.font === 'Aref') {
          // the handwritten face has no Latin glyphs, so only pure Arabic lines use it
          const latin = line.some((u) => u.latin);
          if (latin) {
            drawUnits(line, cursor, fs, color);
          } else {
            const total = widthOf(line, fs);
            let x = RX - total;
            doc.fillColor(color);
            for (const u of line) {
              const w = measure(u, fs);
              doc.font('Aref').fontSize(fs).text(u.text, x, cursor, { lineBreak: false });
              x += w + fs * GAP;
            }
          }
        } else {
          drawUnits(line, cursor, fs, color);
        }
        cursor += fs * lh;
      }
      return cursor;
    };

    const latinLine = (text: string, y: number, size: number, color: string, spacing = 0) =>
      doc
        .font('Sans')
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
      .font('Sans')
      .fontSize(21)
      .fillColor(PLUM)
      .text('MoCourse', LX, logoY + 8, { width: colW - logo - 9, align: 'right', lineBreak: false });

    // ---- heading ----
    latinLine('CERTIFICATE OF COMPLETION', 102, 9.5, MUTED, 3);
    const titleBottom = para('شهادة إتمام', 116, 40, PLUM, { lineHeight: 1.35 });
    doc.rect(RX - 40, titleBottom + 4, 40, 3).fill(MINT);

    // ---- the award ----
    let y = titleBottom + 22;
    y = para('تُمنح هذه الشهادة إلى', y, 13, MUTED);
    y = para(data.studentName, y + 2, 27, INK, { maxLines: 2, lineHeight: 1.45 });
    y = para('لإتمامه بنجاح كورس', y + 4, 13, MUTED);
    y = para(data.courseTitle, y + 3, 18, PLUM, { maxLines: 2, lineHeight: 1.6 });

    // ---- meta: hours, completion date, issue date ----
    const meta: string[] = [];
    if (data.durationHours && data.durationHours > 0) meta.push(data.durationHours + ' ساعة تدريبية');
    if (data.completedAt) meta.push('أُكمل في ' + formatDate(data.completedAt));
    meta.push('صدرت في ' + formatDate(data.issuedAt));
    y = para(meta.join(' · '), y + 6, 12, MUTED, { maxLines: 2, lineHeight: 1.5 });

    // ---- verify note with its short rule ----
    const verifyY = y + 16;
    doc.rect(RX - 26, verifyY + 6, 26, 1).fill(LINE);
    para('شهادة موثقة برقم يمكن التحقق منه على المنصة', verifyY, 11, MUTED);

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
        .font('Sans')
        .fontSize(7)
        .fillColor(PLUM_LIGHT)
        .text('MOCOURSE', 0, 87, { width: 120, align: 'center', characterSpacing: 1.3, lineBreak: false });
      doc.restore();
    }

    const sigY = 486;
    const sigHalf = 74;
    // teacher (right)
    doc.moveTo(RX - sigHalf, sigY).lineTo(RX, sigY).lineWidth(1).stroke(LINE);
    if (data.instructorName) {
      // one string in one call: the handwritten face shapes and spaces the name itself
      const latin = /[A-Za-z]/.test(data.instructorName);
      doc
        .font(latin ? 'Sans' : 'Aref')
        .fontSize(18)
        .fillColor(PLUM)
        .text(data.instructorName, RX - 150, sigY - 31, { width: 150, align: 'right', lineBreak: false });
    }
    doc.font('Naskh').fontSize(10).fillColor(MUTED).text('المدرّس', RX - sigHalf, sigY + 5, { width: sigHalf, align: 'right', lineBreak: false });
    // platform (left)
    doc.moveTo(LX, sigY).lineTo(LX + sigHalf, sigY).lineWidth(1).stroke(LINE);
    doc
      .font('Sans')
      .fontSize(15)
      .fillColor(PLUM)
      .text('MoCourse', LX, sigY - 23, { width: sigHalf, align: 'left', lineBreak: false });
    doc.font('Naskh').fontSize(10).fillColor(MUTED).text('المنصة', LX, sigY + 5, { width: sigHalf, align: 'left', lineBreak: false });

    // ---- certificate number ----
    para('رقم الشهادة: ' + data.certificateNumber, 534, 11, MUTED);

    doc.end();
  });
}
