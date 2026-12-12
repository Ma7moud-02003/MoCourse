import { createHash, randomBytes, timingSafeEqual } from 'crypto';

/** The link works for one hour and once. */
export const RESET_TTL_MS = 60 * 60 * 1000;
/** One reset email per account a minute, so the form cannot be used to flood somebody's inbox. */
export const RESET_COOLDOWN_MS = 60 * 1000;

/** 32 random bytes as hex. Only its sha256 is stored, so a database leak does not hand out working links. */
export const newResetToken = (): string => randomBytes(32).toString('hex');
export const hashResetToken = (token: string): string => createHash('sha256').update(token).digest('hex');
export const isResetTokenShape = (token: unknown): token is string => typeof token === 'string' && /^[a-f0-9]{64}$/.test(token);
export function resetTokenMatches(token: string, hash: string): boolean {
  const a = Buffer.from(hashResetToken(token), 'hex');
  const b = Buffer.from(hash, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Base of the link in the email: FRONTEND_URL, else the first CORS_ORIGIN that is not localhost, else the first one. Never taken from the request. */
export function frontendBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const own = env.FRONTEND_URL?.trim();
  if (own) return own.replace(/\/+$/, '');
  const list = String(env.CORS_ORIGIN ?? '').split(',').map((o) => o.trim().replace(/\/+$/, '')).filter(Boolean);
  const real = list.find((o) => !/localhost|127\.0\.0\.1/.test(o));
  return real ?? list[0] ?? 'http://localhost:4200';
}

export function resetEmail(link: string): { subject: string; text: string } {
  return {
    subject: 'إعادة تعيين كلمة السر في MoCourse',
    text:
      `أهلا بيك في MoCourse\n\n` +
      `طلبت إعادة تعيين كلمة السر. افتح اللينك ده وحط كلمة سر جديدة:\n${link}\n\n` +
      `اللينك صالح لمدة ساعة ويشتغل مرة واحدة بس. لو حسابك مسجل بجوجل ومعندكش كلمة سر، نفس اللينك بيخليك تحط واحدة. ` +
      `لو مطلبتش ده تجاهل الرسالة وكلمة السر بتاعتك زي ما هي.\n`,
  };
}
