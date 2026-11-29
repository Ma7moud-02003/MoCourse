import { createHash, randomInt, timingSafeEqual } from 'crypto';

export const CODE_TTL_MS = 10 * 60 * 1000;
export const RESEND_COOLDOWN_MS = 60 * 1000;
export const MAX_CODE_ATTEMPTS = 5;

export const newCode = (): string => String(randomInt(0, 1000000)).padStart(6, '0');
export const hashCode = (code: string): string => createHash('sha256').update(code).digest('hex');
export function codeMatches(code: string, hash: string): boolean {
  const a = Buffer.from(hashCode(code), 'hex');
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function codeEmail(code: string): { subject: string; text: string } {
  return {
    subject: 'كود تأكيد حسابك في MoCourse',
    text: `أهلا بيك في MoCourse\n\nكود التأكيد بتاعك: ${code}\n\nالكود صالح لمدة 10 دقايق. لو مطلبتش إنشاء حساب تجاهل الرسالة دي.\n`,
  };
}
