/**
 * The small checks behind the teacher page extras: the intro video link and the WhatsApp number.
 * Both are kept out of the DTO because the page needs them in two places (the settings and the
 * public page), and the same rule has to hold in both.
 */

export type IntroVideoProvider = 'youtube' | 'vimeo';

export interface IntroVideo {
  provider: IntroVideoProvider;
  id: string;
  /** what goes inside the iframe on the page */
  embedUrl: string;
}

const YOUTUBE_ID = /^[A-Za-z0-9_-]{6,20}$/;
const VIMEO_ID = /^\d{6,12}$/;

/**
 * A YouTube or Vimeo link, in any shape people actually copy (a watch link, youtu.be, shorts,
 * an embed link, with or without the query string). Anything else is refused: the page embeds it
 * in an iframe, so only these two players are allowed.
 */
export function parseIntroVideo(raw: string | null | undefined): IntroVideo | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  let url: URL;
  try {
    url = new URL(text.startsWith('http') ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, '').toLowerCase();
  const parts = url.pathname.split('/').filter(Boolean);

  let id = '';
  if (host === 'youtu.be') id = parts[0] ?? '';
  else if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtube-nocookie.com') {
    if (parts[0] === 'watch') id = url.searchParams.get('v') ?? '';
    else if (parts[0] === 'shorts' || parts[0] === 'embed' || parts[0] === 'live') id = parts[1] ?? '';
  } else if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    id = parts[0] === 'video' ? (parts[1] ?? '') : (parts[0] ?? '');
  }

  if (YOUTUBE_ID.test(id) && (host === 'youtu.be' || host.includes('youtube'))) {
    return { provider: 'youtube', id, embedUrl: `https://www.youtube-nocookie.com/embed/${id}` };
  }
  if (VIMEO_ID.test(id) && host.includes('vimeo')) {
    return { provider: 'vimeo', id, embedUrl: `https://player.vimeo.com/video/${id}` };
  }
  return null;
}

/** The message shown when the link is not a YouTube or Vimeo one; null when it is fine or empty. */
export function introVideoProblem(raw: string | null | undefined): string | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  return parseIntroVideo(text) ? null : 'حط لينك فيديو من يوتيوب أو فيميو بس';
}

/** A WhatsApp number as it is stored and as it goes into a wa.me link: digits only, no + and no spaces. */
export function whatsappDigits(raw: string | null | undefined): string | null {
  const digits = String(raw ?? '').replace(/[^\d]/g, '');
  if (digits.length < 8 || digits.length > 15) return null;
  return digits;
}

/** The message shown when the number cannot be a WhatsApp number; null when it is fine or empty. */
export function whatsappProblem(raw: string | null | undefined): string | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  return whatsappDigits(text) ? null : 'اكتب رقم الواتساب بالكود الدولي، مثال: +201012345678';
}
