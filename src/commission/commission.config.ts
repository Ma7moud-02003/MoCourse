/**
 * Platform commission: what the platform takes from a teacher's monthly earnings.
 *
 * Everything here is switched off unless COMMISSION_ENABLED is exactly "true". The flag is read
 * on every call (never cached) so it can be turned on or off with one environment change.
 */
export const COMMISSION_FLAG_ENV = 'COMMISSION_ENABLED';

/** percent of a teacher's monthly earnings that the platform takes */
export const COMMISSION_RATE_PERCENT = 10;

/** days after the month ends before the invoice is overdue and adding content is blocked */
export const COMMISSION_DUE_DAYS = 7;

/**
 * How many days before an invoice's due date the teacher gets a reminder (push + in-app).
 * One reminder per invoice, sent by the daily cron job (api/cron/invoice-reminder).
 */
export const COMMISSION_REMINDER_DAYS = 3;

/** at most one reminder per invoice per this many hours, so a re-run never repeats itself */
export const COMMISSION_REMINDER_QUIET_HOURS = 20;

export function isCommissionEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env[COMMISSION_FLAG_ENV] ?? '').trim().toLowerCase() === 'true';
}

export type PayInstruction = { method: string; value: string };

// where the platform's own money lands; the teacher pays the platform the same way students pay him
const PAY_ENV: [string, string][] = [
  ['COMMISSION_PAY_INSTAPAY', 'إنستاباي'],
  ['COMMISSION_PAY_VODAFONE', 'فودافون كاش'],
  ['COMMISSION_PAY_ORANGE', 'أورنج كاش'],
  ['COMMISSION_PAY_BANK', 'حساب بنكي'],
];

export function commissionPayInstructions(env: NodeJS.ProcessEnv = process.env): PayInstruction[] {
  return PAY_ENV.map(([key, method]) => ({ method, value: String(env[key] ?? '').trim() })).filter((row) => row.value);
}

export function commissionPayOwner(env: NodeJS.ProcessEnv = process.env): string | null {
  const owner = String(env.COMMISSION_PAY_OWNER ?? '').trim();
  return owner || null;
}

/**
 * The moment the platform's cut starts counting. Transfers accepted before it are never counted, so
 * turning the feature on does not reach back into months from before it existed. Unset or unreadable
 * means every accepted transfer counts, exactly as before.
 */
export const COMMISSION_START_ENV = 'COMMISSION_START_AT';

export function commissionStartAt(env: NodeJS.ProcessEnv = process.env): Date | null {
  const raw = String(env[COMMISSION_START_ENV] ?? '').trim();
  if (!raw) return null;
  const at = new Date(raw);
  return Number.isNaN(at.getTime()) ? null : at;
}
