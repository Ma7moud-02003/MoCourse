/**
 * A commission period is one calendar month in the platform's own timezone, not in UTC.
 * A transfer accepted at 00:30 on the 1st in Cairo belongs to the new month, even though that
 * same instant is still the previous month in UTC. Everything here is pure and takes the zone
 * as an argument so it can be tested without a database.
 */
export const COMMISSION_TIMEZONE = 'Africa/Cairo';

const PERIOD = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function isValidPeriod(period: unknown): period is string {
  return typeof period === 'string' && PERIOD.test(period);
}

export function periodParts(period: string): { year: number; month: number } {
  const match = PERIOD.exec(period);
  if (!match) throw new Error(`not a period: ${period}`);
  return { year: Number(match[1]), month: Number(match[2]) };
}

export function formatPeriod(year: number, month: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`;
}

/** How far the zone is from UTC at that instant, in ms (Cairo is +2 in winter, +3 while DST runs). */
function zoneOffsetMs(instant: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? '0');
  // "hour" can come back as 24 for midnight in some engines
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour') % 24, get('minute'), get('second'));
  return asUtc - instant.getTime();
}

/** The instant at which the zone's wall clock reads year-month-day hour:minute. */
export function zonedTime(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone = COMMISSION_TIMEZONE,
): Date {
  const wall = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const firstGuess = wall - zoneOffsetMs(new Date(wall), timeZone);
  // the offset at the guess can differ from the offset at the wall time (the hour the zone jumps)
  const corrected = wall - zoneOffsetMs(new Date(firstGuess), timeZone);
  return new Date(corrected);
}

/** Which period an instant falls in. */
export function periodOf(instant: Date, timeZone = COMMISSION_TIMEZONE): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, year: 'numeric', month: '2-digit' }).formatToParts(instant);
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  return `${year}-${month}`;
}

export function addMonths(period: string, months: number): string {
  const { year, month } = periodParts(period);
  const total = year * 12 + (month - 1) + months;
  return formatPeriod(Math.floor(total / 12), (total % 12) + 1);
}

/** 00:00 in the zone on the 1st of the period. */
export function periodStart(period: string, timeZone = COMMISSION_TIMEZONE): Date {
  const { year, month } = periodParts(period);
  return zonedTime(year, month, 1, 0, 0, timeZone);
}

/** 00:00 on the 1st of the next period: the month is over at exactly this instant. */
export function periodEnd(period: string, timeZone = COMMISSION_TIMEZONE): Date {
  const next = periodParts(addMonths(period, 1));
  return zonedTime(next.year, next.month, 1, 0, 0, timeZone);
}

/** The last month that has already ended at `now`; the month `now` is in is still open. */
export function lastClosedPeriod(now: Date = new Date()): string {
  return addMonths(periodOf(now), -1);
}

export function addDays(instant: Date, days: number): Date {
  return new Date(instant.getTime() + days * 24 * 60 * 60 * 1000);
}

// Latin digits with Arabic month names, the way the rest of the site writes numbers
const AR = 'ar-EG-u-nu-latn';

export function periodLabelAr(period: string, timeZone = COMMISSION_TIMEZONE): string {
  return new Intl.DateTimeFormat(AR, { timeZone, month: 'long', year: 'numeric' }).format(periodStart(period, timeZone));
}

export function dayLabelAr(instant: Date, timeZone = COMMISSION_TIMEZONE): string {
  return new Intl.DateTimeFormat(AR, { timeZone, day: 'numeric', month: 'long', year: 'numeric' }).format(instant);
}
