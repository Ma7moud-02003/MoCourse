// The personal link of a teacher: mocourse.../t/<slug>. Latin letters, digits and dashes only,
// so the link stays short and readable when it is pasted in WhatsApp or Facebook.

const AR: Record<string, string> = {
  'ا': 'a', 'أ': 'a', 'إ': 'e', 'آ': 'a', 'ء': 'a', 'ؤ': 'o', 'ئ': 'e', 'ى': 'a', 'ة': 'a',
  'ب': 'b', 'ت': 't', 'ث': 'th', 'ج': 'g', 'ح': 'h', 'خ': 'kh', 'د': 'd', 'ذ': 'z', 'ر': 'r',
  'ز': 'z', 'س': 's', 'ش': 'sh', 'ص': 's', 'ض': 'd', 'ط': 't', 'ظ': 'z', 'ع': 'a', 'غ': 'gh',
  'ف': 'f', 'ق': 'q', 'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ه': 'h', 'و': 'w', 'ي': 'y',
};

// words that would clash with a route or look official
export const RESERVED_SLUGS = new Set([
  'me', 'admin', 'teacher', 'teachers', 'login', 'register', 'courses', 'api', 'about', 'help',
  'contact', 'privacy', 'terms', 'mocourse', 'dashboard', 'profile', 'settings',
]);

export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,38})[a-z0-9]$/;

export function isValidSlug(slug: string): boolean {
  return SLUG_PATTERN.test(slug) && !slug.includes('--') && !RESERVED_SLUGS.has(slug);
}

/** "أ. أحمد سمير" -> "ahmd-smyr". Titles like "أ." / "د." are dropped. Falls back to "teacher". */
export function slugFromName(name: string): string {
  const cleaned = name
    .replace(/(^|\s)(أ|د|م|ا)\.\s*/g, ' ')
    .replace(/[\u064B-\u065F\u0640]/g, '');
  let out = '';
  for (const ch of cleaned.toLowerCase()) {
    if (AR[ch]) out += AR[ch];
    else if (/[a-z0-9]/.test(ch)) out += ch;
    else out += '-';
  }
  out = out.replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 36).replace(/-$/, '');
  if (out.length < 3 || RESERVED_SLUGS.has(out)) out = out ? `${out}-teacher` : 'my-teacher';
  return out;
}
