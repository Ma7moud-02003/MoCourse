import { InvoiceReminderService } from './invoice-reminder.service';
import { CommissionInvoiceStatus } from 'src/utils/enums/commissionInvoiceStatus.enum';
import { NotificationType } from 'src/utils/enums/notification.enum';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-12-09T08:00:00+02:00');

const invoice = (over: any = {}) => ({
  id: 4,
  teacherId: 12,
  period: '2026-11',
  earnings: 2500,
  amount: 250,
  ratePercent: 10,
  status: CommissionInvoiceStatus.PENDING,
  dueAt: new Date(now.getTime() + 2 * DAY),
  paidAt: null,
  submittedAt: null,
  remindedAt: null,
  ...over,
});

const make = () => {
  const invoices: any = {
    find: jest.fn().mockResolvedValue([]),
    update: jest.fn().mockResolvedValue({ affected: 1 }),
  };
  const notifications: any = { creatNotification: jest.fn().mockResolvedValue(undefined) };
  return { service: new InvoiceReminderService(invoices, notifications), invoices, notifications };
};

beforeEach(() => {
  process.env.COMMISSION_ENABLED = 'true';
});

afterAll(() => {
  delete process.env.COMMISSION_ENABLED;
});

describe('InvoiceReminderService', () => {
  it('does nothing at all while the commission flag is off', async () => {
    delete process.env.COMMISSION_ENABLED;
    const { service, invoices, notifications } = make();
    expect(await service.run(now)).toEqual({ enabled: false, reminded: 0, skipped: 'commission-off' });
    expect(invoices.find).not.toHaveBeenCalled();
    expect(notifications.creatNotification).not.toHaveBeenCalled();
  });

  it('reminds a teacher whose invoice is due in a couple of days, and records that it was sent', async () => {
    const { service, invoices, notifications } = make();
    invoices.find.mockResolvedValue([invoice()]);
    expect(await service.run(now)).toEqual({ enabled: true, reminded: 1 });
    expect(notifications.creatNotification).toHaveBeenCalledWith(
      4,
      12,
      'مستحقات المنصة قرّبت',
      expect.stringContaining('250 جنيه'),
      NotificationType.COMMISSION,
    );
    expect(invoices.update).toHaveBeenCalledWith(4, { remindedAt: now });
  });

  it('sends nothing for an invoice that is not due yet, is overdue, paid, or already reminded', async () => {
    const { service, invoices, notifications } = make();
    invoices.find.mockResolvedValue([
      invoice({ id: 1, dueAt: new Date(now.getTime() + 20 * DAY) }),
      invoice({ id: 2, dueAt: new Date(now.getTime() - DAY) }),
      invoice({ id: 3, status: CommissionInvoiceStatus.SUBMITTED }),
      invoice({ id: 5, remindedAt: new Date(now.getTime() - 60 * 60 * 1000) }),
      invoice({ id: 6, amount: 0 }),
      invoice({ id: 7, dueAt: null }),
    ]);
    expect(await service.run(now)).toEqual({ enabled: true, reminded: 0 });
    expect(notifications.creatNotification).not.toHaveBeenCalled();
  });

  it('says "بكرة" when the due date is tomorrow', async () => {
    const { service } = make();
    const text = service.message(invoice({ dueAt: new Date(now.getTime() + DAY / 2) }) as any, now);
    expect(text).toContain('بكرة');
    expect(text).toContain('مستحقات المنصة');
  });

  it('one teacher failing does not stop the next', async () => {
    const { service, invoices, notifications } = make();
    invoices.find.mockResolvedValue([invoice({ id: 1 }), invoice({ id: 2, teacherId: 13 })]);
    notifications.creatNotification.mockRejectedValueOnce(new Error('boom'));
    expect(await service.run(now)).toEqual({ enabled: true, reminded: 1 });
    expect(invoices.update).toHaveBeenCalledWith(2, { remindedAt: now });
  });
});
