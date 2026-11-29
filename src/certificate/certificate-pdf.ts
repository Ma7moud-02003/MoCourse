import PDFDocument from 'pdfkit';
import { NASKH_BASE64, SANS_BASE64 } from './arabic-font';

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
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
}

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
    const W = doc.page.width;
    const H = doc.page.height;
    const plum = '#6B2D86';
    const orange = '#2FB58C'; // mint
    const accent = '#6B2D86'; // plum accent lines
    const goldLight = '#EAFAF4'; // mint light
    const ink = '#2A1636';
    const muted = '#85768F';

    // paper
    doc.rect(0, 0, W, H).fill('#FBF9FD');

    // faint guilloche pattern: crossing sine waves across the page
    doc.save().lineWidth(0.4).strokeOpacity(0.10);
    for (let k = 0; k < 14; k++) {
      for (const dir of [1, -1]) {
        for (let x = 40; x <= W - 40; x += 6) {
          {
          const y = H / 2 + dir * Math.sin((x / W) * Math.PI * 6 + k * 0.45) * (60 + k * 9);
          if (x === 40) doc.moveTo(x, y);
          else doc.lineTo(x, y);
        }
        }
        doc.stroke(plum);
      }
    }
    doc.restore();
    // soften the pattern behind the text with a paper-colored panel
    doc.save().fillOpacity(0.82).roundedRect(70, 150, W - 140, 250, 12).fill('#FBF9FD').restore();

    // top and bottom color bands
    doc.rect(0, 0, W, 14).fill('#55226D');
    doc.rect(0, 14, W, 4).fill(orange);
    doc.rect(0, H - 18, W, 4).fill(orange);
    doc.rect(0, H - 14, W, 14).fill(plum);

    // triple border
    doc.rect(26, 30, W - 52, H - 60).lineWidth(3).stroke(plum);
    doc.rect(33, 37, W - 66, H - 74).lineWidth(1).stroke(orange);
    doc.rect(38, 42, W - 76, H - 84).lineWidth(0.5).stroke(orange);

    // corner ornaments: quarter arcs and a small diamond
    const corner = (cx: number, cy: number, sx: number, sy: number) => {
      doc.save().translate(cx, cy).scale(sx, sy);
      for (let r = 16; r <= 40; r += 8) doc.moveTo(r, 0).bezierCurveTo(r, r * 0.56, r * 0.56, r, 0, r).lineWidth(0.9).stroke(accent);
      doc.moveTo(52, 0).lineTo(58, 6).lineTo(52, 12).lineTo(46, 6).closePath().fill(orange);
      doc.moveTo(0, 52).lineTo(6, 58).lineTo(0, 64).lineTo(-6, 58).closePath().fill(orange);
      doc.restore();
    };
    corner(42, 46, 1, 1);
    corner(W - 42, 46, -1, 1);
    corner(42, H - 46, 1, -1);
    corner(W - 42, H - 46, -1, -1);

    // Right-to-left line, centered on cx. PDFKit shapes Arabic and orders the letters inside one Arabic run;
    // the runs themselves are placed right to left here so Latin names and numbers read correctly.
    const center = (text: string, y: number, size: number, color: string, cx = W / 2, maxWidth = W - 160) => {
      // one unit per Arabic word or Latin run, in logical order; spaces are drawn as explicit gaps
      // (the Arabic font drops some spaces at run edges)
      const units = splitRuns(text).flatMap((r) =>
        r.latin ? [{ latin: true, text: r.text }] : r.text.split(/\s+/).filter(Boolean).map((t) => ({ latin: false, text: t })),
      );
      let fs = size;
      const widthOf = (u: { latin: boolean; text: string }) => doc.font(u.latin ? 'Sans' : 'Naskh').fontSize(fs).widthOfString(u.text);
      const total = () => units.reduce((sum, u) => sum + widthOf(u), 0) + Math.max(0, units.length - 1) * fs * 0.3;
      while (total() > maxWidth && fs > 10) fs -= 1;
      let x = cx + total() / 2;
      doc.fillColor(color);
      for (const u of units) {
        const w = widthOf(u);
        x -= w;
        doc.font(u.latin ? 'Sans' : 'Naskh').fontSize(fs).text(u.text, x, y, { lineBreak: false });
        x -= fs * 0.3;
      }
      return { fs, width: total() };
    };
    const latinCenter = (text: string, y: number, size: number, color: string, cx = W / 2, spacing = 0) => {
      doc.font('Sans').fontSize(size).fillColor(color).text(text, cx - 300, y, { width: 600, align: 'center', characterSpacing: spacing, lineBreak: false });
    };
    const flourish = (cy: number, half: number) => {
      doc.moveTo(W / 2 - half, cy).lineTo(W / 2 - 14, cy).lineWidth(0.8).stroke(accent);
      doc.moveTo(W / 2 + 14, cy).lineTo(W / 2 + half, cy).lineWidth(0.8).stroke(accent);
      doc.moveTo(W / 2, cy - 5).lineTo(W / 2 + 5, cy).lineTo(W / 2, cy + 5).lineTo(W / 2 - 5, cy).closePath().fill(orange);
    };

    // header
    latinCenter('MoCourse', 56, 20, orange, W / 2, 4);
    center('شهادة إتمام', 70, 44, plum);
    latinCenter('CERTIFICATE OF COMPLETION', 138, 11, muted, W / 2, 3);
    flourish(158, 150);

    // body
    center('تشهد منصة MoCourse بأن', 168, 20, ink);
    const nameLine = center(data.studentName, 198, 38, plum);
    const nameW = Math.min(nameLine.width + 60, W - 200);
    doc.moveTo(W / 2 - nameW / 2, 250).lineTo(W / 2 + nameW / 2, 250).lineWidth(1).stroke(orange);
    center('قد أتم بنجاح كورس', 262, 20, ink);
    center(data.courseTitle, 292, 30, ink, W / 2, W - 200);

    // details row: hours, completion date, instructor
    const details: string[] = [];
    if (data.durationHours && data.durationHours > 0) details.push(`مدة الكورس: ${data.durationHours} ساعة`);
    if (data.completedAt) details.push(`تاريخ الإتمام: ${formatDate(data.completedAt)}`);
    details.push(`تاريخ الإصدار: ${formatDate(data.issuedAt)}`);
    const colW = (W - 200) / details.length;
    details.forEach((d, i) => {
      // first item sits on the right (Arabic reading order)
      const cx = W - 100 - colW * i - colW / 2;
      center(d, 346, 15, ink, cx, colW - 20);
      if (i > 0) doc.moveTo(cx + colW / 2, 342).lineTo(cx + colW / 2, 366).lineWidth(0.6).stroke(goldLight);
    });

    // seal: starburst medal with two ribbon tails
    const sx = W / 2;
    const sy = 436;
    doc.moveTo(sx - 18, sy + 20).lineTo(sx - 30, sy + 70).lineTo(sx - 15, sy + 60).lineTo(sx - 6, sy + 72).lineTo(sx + 2, sy + 24).closePath().fill(plum);
    doc.moveTo(sx + 18, sy + 20).lineTo(sx + 30, sy + 70).lineTo(sx + 15, sy + 60).lineTo(sx + 6, sy + 72).lineTo(sx - 2, sy + 24).closePath().fill(orange);
    const points = 28;
    for (let i = 0; i <= points * 2; i++) {
      const a = (Math.PI * i) / points;
      const r = i % 2 === 0 ? 44 : 38;
      const px = sx + Math.cos(a) * r;
      const py = sy + Math.sin(a) * r;
      if (i === 0) doc.moveTo(px, py);
      else doc.lineTo(px, py);
    }
    doc.closePath().fill(orange);
    doc.circle(sx, sy, 33).lineWidth(1.5).fillAndStroke(plum, goldLight);
    doc.circle(sx, sy, 28).lineWidth(0.6).stroke(goldLight);
    latinCenter('Mo', sy - 14, 24, goldLight, sx);
    latinCenter('COURSE', sy + 11, 6, goldLight, sx, 1.5);

    // signature lines
    const sigY = 466;
    const sig = (cx: number, label: string, value?: string) => {
      doc.moveTo(cx - 90, sigY).lineTo(cx + 90, sigY).lineWidth(0.8).stroke(ink);
      if (value) center(value, sigY - 26, 17, plum, cx, 170);
      center(label, sigY + 4, 12, muted, cx, 170);
    };
    sig(W - 170, 'المدرس', data.instructorName || undefined);
    sig(170, 'إدارة المنصة', 'MoCourse');

    // certificate number box
    const boxW = 250;
    doc.roundedRect(W / 2 - boxW / 2, H - 80, boxW, 24, 5).lineWidth(0.8).fillAndStroke('#EAFAF4', orange);
    center(`رقم الشهادة: ${data.certificateNumber}`, H - 77, 14, plum, W / 2, boxW - 16);
    center('للتحقق من صحة الشهادة ادخل رقمها في صفحة التحقق على منصة MoCourse', H - 54, 9, muted, W / 2, W - 300);

    doc.end();
  });
}
