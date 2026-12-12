import { BadRequestException } from '@nestjs/common';

export const WHATSAPP_GROUP_URL_MESSAGE =
  'رابط جروب واتساب لازم يبدأ بـ chat.whatsapp.com أو whatsapp.com (انسخه من دعوة الجروب في واتساب)';

// the part after the host: the invite code WhatsApp makes (letters, digits, - and _)
const CODE = /^[A-Za-z0-9_-]{10,64}$/;

/**
 * The teacher's WhatsApp group link, checked and cleaned.
 *
 * - undefined (nothing sent): the caller leaves the saved link as it is.
 * - null (empty text): the teacher removed the link.
 * - a string: only a real WhatsApp address is accepted: https://chat.whatsapp.com/<code>, or
 *   whatsapp.com / www.whatsapp.com with /channel/<code> or /invite/<code>. Anything else
 *   (another site, a look-alike host, a login in the address, a port, a made-up path) is refused,
 *   so the button on the course page can never send a student somewhere else.
 * - the answer is rebuilt from the parts we checked: no query string, no #fragment.
 */
export function normalizeWhatsappGroupUrl(raw: unknown): string | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== 'string') throw new BadRequestException(WHATSAPP_GROUP_URL_MESSAGE);
  const text = raw.trim();
  if (text === '' || text === 'null') return null;
  if (text.length > 200) throw new BadRequestException(WHATSAPP_GROUP_URL_MESSAGE);
  // a link pasted without "https://" is fine
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new BadRequestException(WHATSAPP_GROUP_URL_MESSAGE);
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) {
    throw new BadRequestException(WHATSAPP_GROUP_URL_MESSAGE);
  }
  const parts = url.pathname.split('/').filter(Boolean);
  const host = url.hostname.toLowerCase();
  if (host === 'chat.whatsapp.com' && parts.length === 1 && CODE.test(parts[0])) {
    return `https://chat.whatsapp.com/${parts[0]}`;
  }
  if (
    (host === 'whatsapp.com' || host === 'www.whatsapp.com') &&
    parts.length === 2 &&
    (parts[0] === 'channel' || parts[0] === 'invite') &&
    CODE.test(parts[1])
  ) {
    return `https://${host}/${parts[0]}/${parts[1]}`;
  }
  throw new BadRequestException(WHATSAPP_GROUP_URL_MESSAGE);
}
