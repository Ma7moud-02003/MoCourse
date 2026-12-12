import { CommissionInvoiceStatus } from 'src/utils/enums/commissionInvoiceStatus.enum';
import { COMMISSION_DUE_DAYS, COMMISSION_RATE_PERCENT } from './commission.config';
import { addDays, lastClosedPeriod, periodEnd, periodLabelAr, dayLabelAr } from './commission-period';

/** One teacher's accepted subscriptions inside one month, already summed. */
export type EarningRow = { teacherId: number; period: string; earnings: number };

/** The parts of a stored invoice the calculation cares about. */
export type InvoiceLike = {
  id: number;
  teacherId: number;
  period: string;
  earnings: number;
  amount: number;
  status: CommissionInvoiceStatus;
  dueAt: Date | null;
};

export type InvoicePlan = {
  kind: 'create' | 'update' | 'void';
  id: number | null;
  teacherId: number;
  period: string;
  earnings: number;
  amount: number;
  status: CommissionInvoiceStatus;
  dueAt: Date | null;
  freeMonth: boolean;
  /** true when the teacher should be told: a new amount, or one that went up */
  notify: boolean;
};

/**
 * The platform's cut for a month: the rate of the month's earnings, rounded UP to the whole pound.
 * Rounding up means the platform never collects less than the rate and the teacher never pays more
 * than one pound over it, and a teacher with a few pounds of earnings still owes something.
 */
export function commissionFor(earnings: number, ratePercent = COMMISSION_RATE_PERCENT): number {
  if (!Number.isFinite(earnings) || earnings <= 0) return 0;
  return Math.ceil((earnings * ratePercent) / 100);
}

/** When the invoice for a month falls due: a fixed number of days after the month ends, at 00:00 Cairo. */
export function dueDateFor(period: string): Date {
  return addDays(periodEnd(period), COMMISSION_DUE_DAYS);
}

/**
 * What the platform should invoice, from every month of accepted earnings plus the invoices already stored.
 *
 * - a month is only invoiced once it has ended; the running month is shown but never billed
 * - the teacher's first month with earnings is free (nothing to pay), so a new teacher can try the platform
 * - every later month is `rate`% of that month's earnings, rounded up to the whole pound
 * - an invoice already marked paid or free is never recalculated: it is the record of a real transfer
 * - an unpaid invoice for a month that no longer has earnings (a purchase was removed) is voided
 */
export function planInvoices(rows: EarningRow[], existing: InvoiceLike[], now: Date = new Date()): InvoicePlan[] {
  const closed = lastClosedPeriod(now);
  const byTeacher = new Map<number, EarningRow[]>();
  for (const row of rows) {
    if (!row.earnings || row.earnings <= 0) continue;
    if (row.period > closed) continue; // still open
    const list = byTeacher.get(row.teacherId) ?? [];
    list.push(row);
    byTeacher.set(row.teacherId, list);
  }

  const stored = new Map<string, InvoiceLike>();
  for (const invoice of existing) stored.set(`${invoice.teacherId}|${invoice.period}`, invoice);

  const plans: InvoicePlan[] = [];
  for (const [teacherId, months] of byTeacher) {
    months.sort((a, b) => (a.period < b.period ? -1 : a.period > b.period ? 1 : 0));
    const firstMonth = months[0].period;
    for (const month of months) {
      const freeMonth = month.period === firstMonth;
      const amount = freeMonth ? 0 : commissionFor(month.earnings);
      const dueAt = freeMonth ? null : dueDateFor(month.period);
      const current = stored.get(`${teacherId}|${month.period}`);
      if (!current) {
        plans.push({
          kind: 'create',
          id: null,
          teacherId,
          period: month.period,
          earnings: month.earnings,
          amount,
          status: freeMonth ? CommissionInvoiceStatus.FREE : CommissionInvoiceStatus.PENDING,
          dueAt,
          freeMonth,
          notify: amount > 0,
        });
        continue;
      }
      // a settled month stays as it was recorded
      if (current.status === CommissionInvoiceStatus.PAID || current.status === CommissionInvoiceStatus.FREE) continue;
      const changed = current.earnings !== month.earnings || current.amount !== amount;
      const wasVoid = current.status === CommissionInvoiceStatus.VOID;
      if (!changed && !wasVoid) continue;
      plans.push({
        kind: 'update',
        id: current.id,
        teacherId,
        period: month.period,
        earnings: month.earnings,
        amount,
        status: freeMonth
          ? CommissionInvoiceStatus.FREE
          : wasVoid
            ? CommissionInvoiceStatus.PENDING
            : current.status,
        dueAt,
        freeMonth,
        notify: amount > current.amount,
      });
    }
  }

  // an unpaid invoice whose month has no earnings any more: nothing is owed, so it is voided
  for (const invoice of existing) {
    if (invoice.status !== CommissionInvoiceStatus.PENDING && invoice.status !== CommissionInvoiceStatus.SUBMITTED) continue;
    if (invoice.period > closed) continue;
    const months = byTeacher.get(invoice.teacherId) ?? [];
    if (months.some((month) => month.period === invoice.period)) continue;
    plans.push({
      kind: 'void',
      id: invoice.id,
      teacherId: invoice.teacherId,
      period: invoice.period,
      earnings: 0,
      amount: 0,
      status: CommissionInvoiceStatus.VOID,
      dueAt: invoice.dueAt,
      freeMonth: false,
      notify: false,
    });
  }

  return plans;
}

export type BlockState = {
  /** adding courses and lessons is refused right now */
  blocked: boolean;
  /** what is owed across every month that is past its due date */
  amount: number;
  /** those months, oldest first */
  months: string[];
  /** the earliest due date that was missed */
  dueAt: Date | null;
  /** every past-due month is already waiting for the admin to confirm */
  awaitingAdmin: boolean;
  /** the nearest due date that has not passed yet (an unpaid month that is not late) */
  nextDueAt: Date | null;
};

export type OpenInvoice = { period: string; amount: number; status: CommissionInvoiceStatus; dueAt: Date | null };

/**
 * Whether the teacher is blocked, from his unpaid invoices. Only a month that is past its due date
 * blocks him: an invoice that is still inside its grace days is shown but changes nothing.
 */
export function blockFrom(invoices: OpenInvoice[], now: Date = new Date()): BlockState {
  const unpaid = invoices.filter((invoice) => invoice.amount > 0 && invoice.status !== CommissionInvoiceStatus.PAID);
  const late = unpaid
    .filter((invoice) => invoice.dueAt != null && invoice.dueAt.getTime() <= now.getTime())
    .sort((a, b) => (a.period < b.period ? -1 : 1));
  const later = unpaid
    .filter((invoice) => invoice.dueAt != null && invoice.dueAt.getTime() > now.getTime())
    .sort((a, b) => a.dueAt!.getTime() - b.dueAt!.getTime());
  if (!late.length) {
    return { blocked: false, amount: 0, months: [], dueAt: null, awaitingAdmin: false, nextDueAt: later[0]?.dueAt ?? null };
  }
  return {
    blocked: true,
    amount: late.reduce((sum, invoice) => sum + invoice.amount, 0),
    months: late.map((invoice) => invoice.period),
    dueAt: late[0].dueAt,
    awaitingAdmin: late.every((invoice) => invoice.status === CommissionInvoiceStatus.SUBMITTED),
    nextDueAt: null,
  };
}

/** The message the teacher sees instead of a silent failure when adding a course or a lesson is refused. */
export function blockMessage(state: BlockState): string {
  const months = state.months.map((period) => periodLabelAr(period)).join(' و');
  const due = state.dueAt ? dayLabelAr(state.dueAt) : '';
  const waiting = state.awaitingAdmin
    ? ' إشعار الدفع اللي بعتّه وصل، ومستني تأكيد الإدارة.'
    : '';
  return (
    `مستحقات المنصة عن ${months} لسه متدفعتش: ${state.amount} جنيه، وآخر موعد للدفع كان ${due}. ` +
    `سدّدها من صفحة "مستحقات المنصة"، وبعد ما الإدارة تأكد الدفع هتقدر تضيف كورسات ودروس جديدة. ` +
    `كورساتك الحالية والطلاب المشتركين فيها شغالين عادي.` +
    waiting
  );
}
