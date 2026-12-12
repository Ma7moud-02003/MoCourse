/**
 * Phone numbers on a student's profile.
 *
 * They are contact data only: the student still signs in with his email, and a number is never an
 * identity. Numbers are stored in one shape (international, starting with +) so the teacher's
 * WhatsApp button and any later SMS work without guessing the country.
 */

/** The one number shape we keep: a plus and 8 to 15 digits, or null when the field was left empty. */
export function normalizePhone(raw: unknown): string | null {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  let value = text.replace(/[\s\-()]/g, '');
  // 00 20 101... is the same as +20 101...
  if (value.startsWith('00')) value = `+${value.slice(2)}`;
  // a local Egyptian mobile: 01012345678 -> +201012345678
  if (/^01\d{9}$/.test(value)) value = `+20${value.slice(1)}`;
  // 201012345678 without the plus
  if (/^20\d{10}$/.test(value)) value = `+${value}`;
  if (!/^\+?\d{8,15}$/.test(value)) return null;
  return value.startsWith('+') ? value : `+${value}`;
}

/** True when what the user typed can be saved as a phone number. */
export function isPhoneText(raw: unknown): boolean {
  const text = String(raw ?? '').trim();
  return text === '' || normalizePhone(text) !== null;
}
