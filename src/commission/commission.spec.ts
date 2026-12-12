import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { CommissionInvoiceStatus } from 'src/utils/enums/commissionInvoiceStatus.enum';
import {
  blockFrom,
  blockMessage,
  commissionFor,
  dueDateFor,
  planInvoices,
  EarningRow,
  InvoiceLike,
} from './commission.calc';
import { lastClosedPeriod, periodEnd, periodLabelAr, periodOf, periodStart } from './commission-period';
import { CommissionService } from './commission.service';

const P = CommissionInvoiceStatus;

// ------------------------------------------------------------------ months

describe('commission months', () => {
  it('a transfer accepted at 23:30 UTC on the last day is still that month in Cairo', () => {
    expect(periodOf(new Date('2026-01-31T21:30:00Z'))).toBe('2026-01');
  });

  it('a transfer accepted at 00:30 Cairo on the 1st belongs to the new month', () => {
    // Cairo is +3 in summer: 2026-06-01 00:30 Cairo = 2026-05-31 21:30 UTC
    expect(periodOf(new Date('2026-05-31T21:30:00Z'))).toBe('2026-06');
  });

  it('a month starts and ends at Cairo midnight, not UTC midnight', () => {
    expect(periodStart('2026-11').toISOString()).toBe('2026-10-31T22:00:00.000Z');
    expect(periodEnd('2026-11').toISOString()).toBe('2026-11-30T22:00:00.000Z');
  });

  it('the running month is never the last closed month', () => {
    expect(lastClosedPeriod(new Date('2026-12-07T20:00:00Z'))).toBe('2026-11');
    expect(lastClosedPeriod(new Date('2026-12-31T21:59:00Z'))).toBe('2026-11');
    expect(lastClosedPeriod(new Date('2026-12-31T22:00:00Z'))).toBe('2026-12');
  });

  it('names a month in Arabic with Latin digits', () => {
    expect(periodLabelAr('2026-11')).toBe('نوفمبر 2026');
  });
});

// ------------------------------------------------------------------ the amount

describe('the commission amount', () => {
  it('is the rate of the month earnings', () => {
    expect(commissionFor(1000)).toBe(100);
    expect(commissionFor(3450)).toBe(345);
  });

  it('rounds up to the whole pound, so it is never under the rate and never more than one pound over', () => {
    expect(commissionFor(305)).toBe(31);
    expect(commissionFor(311)).toBe(32);
    expect(commissionFor(4)).toBe(1);
  });

  it('is nothing when there were no earnings', () => {
    expect(commissionFor(0)).toBe(0);
    expect(commissionFor(-50)).toBe(0);
  });

  it('falls due seven days after the month ends, at Cairo midnight', () => {
    expect(dueDateFor('2026-11').toISOString()).toBe('2026-12-07T22:00:00.000Z');
  });
});

// ------------------------------------------------------------------ the plan

const NOW = new Date('2026-12-07T20:00:00Z');

function invoice(over: Partial<InvoiceLike>): InvoiceLike {
  return { id: 1, teacherId: 1, period: '2026-11', earnings: 0, amount: 0, status: P.PENDING, dueAt: null, ...over };
}

describe('planning the monthly invoices', () => {
  const rows: EarningRow[] = [
    { teacherId: 1, period: '2026-10', earnings: 5000 },
    { teacherId: 1, period: '2026-11', earnings: 3000 },
  ];

  it('leaves the first month with earnings free and charges the rate on the next one', () => {
    const plans = planInvoices(rows, [], NOW);
    expect(plans).toHaveLength(2);
    expect(plans.find((p) => p.period === '2026-10')).toMatchObject({
      kind: 'create',
      amount: 0,
      status: P.FREE,
      dueAt: null,
      notify: false,
    });
    expect(plans.find((p) => p.period === '2026-11')).toMatchObject({
      kind: 'create',
      amount: 300,
      status: P.PENDING,
      notify: true,
    });
  });

  it('never invoices the month that is still running', () => {
    expect(planInvoices([{ teacherId: 2, period: '2026-12', earnings: 9000 }], [], NOW)).toHaveLength(0);
  });

  it('does not touch a month already paid, even if the earnings grew afterwards', () => {
    const plans = planInvoices(rows, [invoice({ id: 7, period: '2026-11', earnings: 1000, amount: 100, status: P.PAID })], NOW);
    expect(plans.filter((p) => p.period === '2026-11')).toHaveLength(0);
  });

  it('does not touch a month already marked free', () => {
    const plans = planInvoices(rows, [invoice({ id: 7, period: '2026-10', earnings: 5000, amount: 0, status: P.FREE })], NOW);
    expect(plans.filter((p) => p.period === '2026-10')).toHaveLength(0);
  });

  it('recalculates a month that is still unpaid when a late transfer is accepted', () => {
    const plans = planInvoices(rows, [invoice({ id: 7, period: '2026-11', earnings: 1000, amount: 100 })], NOW);
    const updates = plans.filter((p) => p.kind === 'update');
    expect(updates).toHaveLength(1);
    expect(updates[0]).toMatchObject({ id: 7, earnings: 3000, amount: 300, notify: true });
  });

  it('does not rewrite an unpaid invoice that is already correct', () => {
    const plans = planInvoices(rows, [invoice({ id: 7, period: '2026-11', earnings: 3000, amount: 300 })], NOW);
    expect(plans.filter((p) => p.kind !== 'create')).toHaveLength(0);
  });

  it('voids an unpaid invoice for a month that no longer has earnings', () => {
    const plans = planInvoices(rows, [invoice({ id: 9, teacherId: 3, period: '2026-09', earnings: 700, amount: 70 })], NOW);
    const voids = plans.filter((p) => p.kind === 'void');
    expect(voids).toHaveLength(1);
    expect(voids[0]).toMatchObject({ id: 9, amount: 0, status: P.VOID });
  });

  it('keeps a settled invoice for a month whose earnings disappeared', () => {
    const plans = planInvoices(rows, [invoice({ id: 9, teacherId: 3, period: '2026-09', earnings: 700, amount: 70, status: P.PAID })], NOW);
    expect(plans.filter((p) => p.teacherId === 3)).toHaveLength(0);
  });
});

// ------------------------------------------------------------------ the block

describe('the block on adding courses and lessons', () => {
  const due = dueDateFor('2026-11');

  it('blocks only once the due date has passed', () => {
    const before = blockFrom([{ period: '2026-11', amount: 300, status: P.PENDING, dueAt: due }], new Date('2026-12-07T21:59:00Z'));
    expect(before.blocked).toBe(false);
    expect(before.nextDueAt?.toISOString()).toBe('2026-12-07T22:00:00.000Z');

    const after = blockFrom([{ period: '2026-11', amount: 300, status: P.PENDING, dueAt: due }], new Date('2026-12-07T22:00:00Z'));
    expect(after.blocked).toBe(true);
    expect(after.amount).toBe(300);
    expect(after.months).toEqual(['2026-11']);
    expect(after.awaitingAdmin).toBe(false);
  });

  it('adds up every late month', () => {
    const state = blockFrom(
      [
        { period: '2026-10', amount: 200, status: P.PENDING, dueAt: dueDateFor('2026-10') },
        { period: '2026-11', amount: 300, status: P.PENDING, dueAt: due },
      ],
      new Date('2026-12-10T00:00:00Z'),
    );
    expect(state.amount).toBe(500);
    expect(state.months).toEqual(['2026-10', '2026-11']);
    expect(state.dueAt?.toISOString()).toBe(dueDateFor('2026-10').toISOString());
  });

  it('says so when the teacher already sent the transfer and the admin has not confirmed', () => {
    const state = blockFrom([{ period: '2026-11', amount: 300, status: P.SUBMITTED, dueAt: due }], new Date('2026-12-10T00:00:00Z'));
    expect(state.blocked).toBe(true);
    expect(state.awaitingAdmin).toBe(true);
    expect(blockMessage(state)).toContain('مستني تأكيد الإدارة');
  });

  it('never blocks on a paid or free month', () => {
    const paid = blockFrom([{ period: '2026-11', amount: 300, status: P.PAID, dueAt: due }], new Date('2026-12-10T00:00:00Z'));
    const free = blockFrom([{ period: '2026-11', amount: 0, status: P.FREE, dueAt: due }], new Date('2026-12-10T00:00:00Z'));
    expect(paid.blocked).toBe(false);
    expect(free.blocked).toBe(false);
  });

  it('tells the teacher what he owes, when it was due, and that his students keep their access', () => {
    const message = blockMessage(blockFrom([{ period: '2026-11', amount: 300, status: P.PENDING, dueAt: due }], new Date('2026-12-10T00:00:00Z')));
    expect(message).toContain('300 جنيه');
    expect(message).toContain('نوفمبر 2026');
    expect(message).toContain('كورساتك الحالية والطلاب المشتركين فيها شغالين عادي');
  });
});

// ------------------------------------------------------------------ the flag

function service(options: { rows?: EarningRow[]; stored?: any[] } = {}) {
  const stored: any[] = options.stored ?? [];
  const invoices: any = {
    find: jest.fn(async () => stored),
    findOne: jest.fn(async ({ where }: any) =>
      stored.find((row) => row.id === where.id && (where.teacherId === undefined || row.teacherId === where.teacherId)) ?? null,
    ),
    create: jest.fn((value) => value),
    save: jest.fn(async (value) => ({ id: 100, ...value })),
    update: jest.fn(async () => ({})),
  };
  const logs: any = { create: jest.fn((v) => v), save: jest.fn(async (v) => v) };
  const dataSource: any = { query: jest.fn(async () => options.rows ?? []) };
  const notifications: any = { creatNotification: jest.fn(async () => ({})) };
  const svc = new CommissionService(invoices, logs, dataSource, notifications);
  return { svc, invoices, dataSource, notifications, logs };
}

describe('with the flag off', () => {
  const before = process.env.COMMISSION_ENABLED;
  afterEach(() => {
    if (before === undefined) delete process.env.COMMISSION_ENABLED;
    else process.env.COMMISSION_ENABLED = before;
  });

  it('does nothing at all, even for a teacher who is past due', async () => {
    delete process.env.COMMISSION_ENABLED;
    const { svc, invoices } = service({
      stored: [{ id: 1, teacherId: 5, period: '2026-11', amount: 900, status: P.PENDING, dueAt: new Date('2026-01-01T00:00:00Z') }],
    });
    await expect(svc.assertCanAddContent(5)).resolves.toBeUndefined();
    expect(invoices.find).not.toHaveBeenCalled();
    await expect(svc.teacherOverview(5)).resolves.toEqual({ enabled: false });
    await expect(svc.markSubmitted(5, 1)).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.adminList(undefined)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('is not turned on by anything but the exact word true', () => {
    process.env.COMMISSION_ENABLED = 'yes';
    expect(service().svc.enabled()).toBe(false);
    process.env.COMMISSION_ENABLED = 'TRUE';
    expect(service().svc.enabled()).toBe(true);
  });
});

describe('with the flag on', () => {
  const before = process.env.COMMISSION_ENABLED;
  beforeEach(() => {
    process.env.COMMISSION_ENABLED = 'true';
  });
  afterEach(() => {
    if (before === undefined) delete process.env.COMMISSION_ENABLED;
    else process.env.COMMISSION_ENABLED = before;
  });

  it('refuses a new course or lesson with the message, not a silent failure', async () => {
    const { svc } = service({
      stored: [{ id: 1, teacherId: 5, period: '2026-11', amount: 900, status: P.PENDING, dueAt: new Date('2026-01-01T00:00:00Z') }],
    });
    await expect(svc.assertCanAddContent(5)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(svc.assertCanAddContent(5)).rejects.toThrow(/مستحقات المنصة/);
  });

  it('lets a teacher who owes nothing add content', async () => {
    const { svc } = service({ stored: [] });
    await expect(svc.assertCanAddContent(5)).resolves.toBeUndefined();
  });

  it('writes the month that ended and tells the teacher only when there is something to pay', async () => {
    const { svc, invoices, notifications } = service({
      rows: [
        { teacherId: 5, period: '2026-10', earnings: 5000 },
        { teacherId: 5, period: '2026-11', earnings: 3000 },
      ],
    });
    const result = await svc.sync(NOW);
    expect(result).toMatchObject({ created: 2, notified: 1 });
    expect(invoices.save).toHaveBeenCalledTimes(2);
    expect(notifications.creatNotification).toHaveBeenCalledTimes(1);
    expect(notifications.creatNotification.mock.calls[0][1]).toBe(5);
  });

  it('confirms a transfer and takes back a wrong confirmation', async () => {
    const stored = [{ id: 3, teacherId: 5, period: '2026-11', amount: 300, status: P.PENDING, dueAt: new Date('2026-12-07T22:00:00Z') }];
    const { svc, invoices, logs } = service({ stored });
    await expect(svc.adminSetStatus(3, 'paid', 1, 'instapay 8891')).resolves.toMatchObject({
      message: expect.stringContaining('مدفوعة'),
    });
    expect(invoices.update).toHaveBeenCalledWith(3, expect.objectContaining({ status: P.PAID, markedPaidById: 1 }));
    expect(logs.save).toHaveBeenCalled();

    stored[0].status = P.PAID;
    await expect(svc.adminSetStatus(3, 'pending', 1)).resolves.toBeTruthy();
    expect(invoices.update).toHaveBeenLastCalledWith(3, expect.objectContaining({ status: P.PENDING, paidAt: null }));
  });

  it('refuses to mark a free month as paid', async () => {
    const { svc } = service({ stored: [{ id: 4, teacherId: 5, period: '2026-10', amount: 0, status: P.FREE }] });
    await expect(svc.adminSetStatus(4, 'paid', 1)).rejects.toThrow(/ملوش مستحقات/);
  });

  it('lets the teacher report a transfer on his own month only', async () => {
    const stored = [{ id: 3, teacherId: 5, period: '2026-11', amount: 300, status: P.PENDING, dueAt: new Date('2026-12-07T22:00:00Z') }];
    const { svc, invoices } = service({ stored });
    await expect(svc.markSubmitted(9, 3, 'x')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.markSubmitted(5, 3, 'instapay 8891')).resolves.toBeTruthy();
    expect(invoices.update).toHaveBeenCalledWith(3, expect.objectContaining({ status: P.SUBMITTED, teacherNote: 'instapay 8891' }));
  });
});

// ------------------------------------------------------------------ the start date

describe('the commission start date', () => {
  const beforeFlag = process.env.COMMISSION_ENABLED;
  const beforeStart = process.env.COMMISSION_START_AT;
  beforeEach(() => {
    process.env.COMMISSION_ENABLED = 'true';
  });
  afterEach(() => {
    if (beforeFlag === undefined) delete process.env.COMMISSION_ENABLED;
    else process.env.COMMISSION_ENABLED = beforeFlag;
    if (beforeStart === undefined) delete process.env.COMMISSION_START_AT;
    else process.env.COMMISSION_START_AT = beforeStart;
  });

  it('counts only transfers accepted on or after the start date', async () => {
    process.env.COMMISSION_START_AT = '2026-12-08T00:00:00+02:00';
    const { svc, dataSource } = service();
    const result = await svc.preview(NOW);
    const [sql, params] = dataSource.query.mock.calls[0];
    expect(sql).toContain('p."paidAt" >= $2::timestamptz');
    expect(params).toHaveLength(2);
    expect(params[1]).toBe(new Date('2026-12-08T00:00:00+02:00').toISOString());
    expect(result.startAt).toBe(new Date('2026-12-08T00:00:00+02:00').toISOString());
  });

  it('counts every accepted transfer when no start date is set', async () => {
    delete process.env.COMMISSION_START_AT;
    const { svc, dataSource } = service();
    const result = await svc.preview(NOW);
    const [sql, params] = dataSource.query.mock.calls[0];
    expect(sql).not.toContain('paidAt" >=');
    expect(params).toHaveLength(1);
    expect(result.startAt).toBeNull();
  });

  it('ignores a start date that is not a real date instead of breaking the calculation', async () => {
    process.env.COMMISSION_START_AT = 'next monday';
    const { svc, dataSource } = service();
    const result = await svc.preview(NOW);
    expect(dataSource.query.mock.calls[0][1]).toHaveLength(1);
    expect(result.startAt).toBeNull();
  });
});

// ------------------------------------------------------------------ reading is free

describe('reading never writes', () => {
  const beforeFlag = process.env.COMMISSION_ENABLED;
  beforeEach(() => {
    process.env.COMMISSION_ENABLED = 'true';
  });
  afterEach(() => {
    if (beforeFlag === undefined) delete process.env.COMMISSION_ENABLED;
    else process.env.COMMISSION_ENABLED = beforeFlag;
  });

  it('the preview lists what the run would create and writes nothing', async () => {
    const { svc, invoices, notifications } = service({
      rows: [
        { teacherId: 5, period: '2026-10', earnings: 5000 },
        { teacherId: 5, period: '2026-11', earnings: 3000 },
      ],
    });
    const result = await svc.preview(NOW);
    expect(result.plans.map((plan) => plan.status)).toEqual([P.FREE, P.PENDING]);
    expect(result.plans.map((plan) => plan.amount)).toEqual([0, 300]);
    expect(invoices.save).not.toHaveBeenCalled();
    expect(invoices.update).not.toHaveBeenCalled();
    expect(notifications.creatNotification).not.toHaveBeenCalled();
  });

  it('the teacher page writes nothing and tells nobody', async () => {
    const { svc, invoices, notifications } = service({
      rows: [{ teacherId: 5, period: '2026-11', earnings: 3000 }],
      stored: [{ id: 1, teacherId: 5, period: '2026-11', earnings: 3000, amount: 300, status: P.PENDING, dueAt: new Date('2026-12-07T22:00:00Z') }],
    });
    await svc.teacherOverview(5, NOW);
    expect(invoices.save).not.toHaveBeenCalled();
    expect(invoices.update).not.toHaveBeenCalled();
    expect(notifications.creatNotification).not.toHaveBeenCalled();
  });

  it('the admin list writes nothing and tells nobody', async () => {
    const { svc, invoices, notifications } = service({
      rows: [
        { teacherId: 5, period: '2026-10', earnings: 5000 },
        { teacherId: 5, period: '2026-11', earnings: 3000 },
      ],
    });
    const list = await svc.adminList(undefined, NOW);
    expect(list.enabled).toBe(true);
    expect(list.invoices).toEqual([]);
    expect(invoices.save).not.toHaveBeenCalled();
    expect(invoices.update).not.toHaveBeenCalled();
    expect(notifications.creatNotification).not.toHaveBeenCalled();
  });

  it('the run is still the one thing that writes and notifies', async () => {
    const { svc, invoices, notifications } = service({
      rows: [
        { teacherId: 5, period: '2026-10', earnings: 5000 },
        { teacherId: 5, period: '2026-11', earnings: 3000 },
      ],
    });
    await svc.sync(NOW);
    expect(invoices.save).toHaveBeenCalledTimes(2);
    expect(notifications.creatNotification).toHaveBeenCalledTimes(1);
  });
});
