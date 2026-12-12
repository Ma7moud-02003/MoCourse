/**
 * The Cloudinary public_id behind a stored secure_url, or null when the URL is not one of our
 * Cloudinary uploads (an empty avatar, a dicebear default, a link to somewhere else).
 *
 * Avatars are uploaded with uploadFile(file, 'user/avatars'), so the stored URL looks like
 *   https://res.cloudinary.com/<cloud>/image/upload/v1712345678/user/avatars/<name>.jpg
 * and the public id is everything after the version, without the file extension.
 * The database keeps only the URL, so the id has to come back out of it when the file is deleted.
 */
export function publicIdFromUrl(url?: string | null): string | null {
  const raw = String(url ?? '').trim();
  if (!raw) return null;

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return null;
  }
  if (parsed.hostname.toLowerCase() !== 'res.cloudinary.com') return null;

  let path: string;
  try {
    path = decodeURIComponent(parsed.pathname);
  } catch {
    path = parsed.pathname;
  }

  // "/image/upload/" and "/raw/upload/" both end in "/upload/"
  const marker = '/upload/';
  const at = path.indexOf(marker);
  if (at === -1) return null;

  let rest = path.slice(at + marker.length).replace(/^\/+/, '');
  if (!rest) return null;

  // a transformation segment (w_200, c_fill, q_auto ...) is not part of the id.
  // Nothing in the app stores transformed URLs, so a URL shaped like that is left alone.
  const first = rest.split('/')[0];
  if (!/^v\d+$/.test(first) && /^[a-z]{1,3}_[^/]+$/.test(first)) return null;

  rest = rest.replace(/^v\d+\//, '');
  const publicId = rest.replace(/\.[a-z0-9]{1,5}$/i, '');
  return publicId || null;
}
