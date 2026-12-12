import { randomInt } from 'crypto';

/**
 * Subscription codes: the teacher makes a code for one student, the student types it instead of
 * paying, and the platform records the price as an earning of that teacher.
 *
 * Everything in this file is pure (no database, no clock of its own) so the rules can be tested
 * on their own, the same way the commission rules are.
 */

/** Codes are read aloud on the phone and typed by students: no 0/O and no 1/I. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export const CODE_LENGTH = 8;

/** how many wrong codes one student may try in an hour before the door closes for a while */
export const MAX_FAILED_REDEMPTIONS_PER_HOUR = 5;

/** how many codes a teacher may make in one go */
export const MAX_CODES_PER_REQUEST = 50;

/** A fresh random code, e.g. "K7M2PQX4". */
export function newCode(length = CODE_LENGTH): string {
  let out = '';
  for (let i = 0; i < length; i++) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

/** What the student typed, cleaned up: capitals only, no spaces and no dashes. */
export function normalizeCode(raw: unknown): string {
  return String(raw ?? '')
    .toUpperCase()
    .replace(/[\s\-_]/g, '');
}

/** True when the text could be one of our codes (checked before touching the database). */
export function isCodeShape(code: string): boolean {
  if (code.length !== CODE_LENGTH) return false;
  for (const letter of code) if (!ALPHABET.includes(letter)) return false;
  return true;
}

export type CodeState = 'available' | 'used' | 'revoked' | 'expired';

/** The parts of a stored code the state depends on. */
export type CodeLike = {
  usedAt: Date | null;
  revokedAt: Date | null;
  expiresAt: Date | null;
};

/**
 * A used code stays "used" even after its date passes (the teacher wants to see who used it),
 * and a revoked one reads "revoked". Otherwise it is expired or still available.
 */
export function codeState(code: CodeLike, now: Date = new Date()): CodeState {
  if (code.usedAt) return 'used';
  if (code.revokedAt) return 'revoked';
  if (code.expiresAt && code.expiresAt.getTime() <= now.getTime()) return 'expired';
  return 'available';
}

export const CODE_STATE_LABELS_AR: Record<CodeState, string> = {
  available: 'متاح',
  used: 'اتستخدم',
  revoked: 'ملغي',
  expired: 'انتهت مدته',
};

export type RedeemReason =
  | 'unknown'
  | 'used'
  | 'revoked'
  | 'expired'
  | 'bound-to-other'
  | 'already-enrolled'
  | 'too-many-attempts'
  | 'course-closed';

export type RedeemOutcome = { ok: true } | { ok: false; reason: RedeemReason; message: string; status: number };

const NO: Record<RedeemReason, { message: string; status: number }> = {
  unknown: { message: 'الكود مش صح. راجع الكود وجرّب تاني.', status: 400 },
  used: { message: 'الكود ده اتستخدم قبل كده. لو محتاج تدخل الكورس، كلّم المدرّس.', status: 400 },
  revoked: { message: 'الكود ده المدرّس ألغاه. اطلب منه كود جديد.', status: 400 },
  expired: { message: 'الكود ده انتهت مدته. اطلب من المدرّس كود جديد.', status: 400 },
  'bound-to-other': { message: 'الكود ده متسجل لإيميل تاني، مش لإيميلك.', status: 400 },
  'already-enrolled': { message: 'إنت مشترك في الكورس ده بالفعل.', status: 400 },
  'too-many-attempts': {
    message: 'جرّبت أكواد غلط كتير. استنى ساعة وبعدها جرّب تاني.',
    status: 429,
  },
  'course-closed': { message: 'الكورس ده مش متاح للاشتراك دلوقتي.', status: 400 },
};

function no(reason: RedeemReason): RedeemOutcome {
  return { ok: false, reason, ...NO[reason] };
}

/** what the code opens, which decides the wording of two refusals */
export type RedeemScope = 'course' | 'section';

export type RedeemInput = {
  /** the stored code, or null when nothing matches what was typed */
  code: (CodeLike & { studentEmail?: string | null }) | null;
  /** the student asking */
  userEmail: string;
  /** he is already in this course */
  alreadyEnrolled: boolean;
  /** the course accepts new students (it is published and not closed) */
  courseOpen: boolean;
  /** wrong codes he tried in the last hour */
  failedAttemptsLastHour: number;
  /** the whole course, or one section of it */
  scope?: RedeemScope;
  now?: Date;
};

/**
 * Whether this student may use this code right now. The order matters: the rate limit is checked
 * first (a blocked student learns nothing about the code), then a code that is not his, then the
 * course, and finally the code's own state.
 */
export function checkRedemption(input: RedeemInput): RedeemOutcome {
  if (input.failedAttemptsLastHour >= MAX_FAILED_REDEMPTIONS_PER_HOUR) return no('too-many-attempts');
  const code = input.code;
  if (!code) return no('unknown');
  const email = String(input.userEmail ?? '').trim().toLowerCase();
  const bound = String(code.studentEmail ?? '').trim().toLowerCase();
  if (bound && bound !== email) return no('bound-to-other');
  if (!input.courseOpen) return no('course-closed');
  const state = codeState(code, input.now);
  if (state === 'used') return no('used');
  if (state === 'revoked') return no('revoked');
  if (state === 'expired') return no('expired');
  if (input.alreadyEnrolled) {
    if (input.scope === 'section') {
      return { ok: false, reason: 'already-enrolled', status: 400, message: 'إنت فاتح الوحدة دي بالفعل.' };
    }
    return no('already-enrolled');
  }
  return { ok: true };
}

/** Only a code that does not exist counts against the student: a real code never burns his tries. */
export function countsAsFailedAttempt(outcome: RedeemOutcome): boolean {
  return !outcome.ok && outcome.reason === 'unknown';
}
