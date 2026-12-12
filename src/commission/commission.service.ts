import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, QueryFailedError, Repository } from 'typeorm';
import { CommissionInvoiceEntity } from './commission-invoice.entity';
import { AdminLogEntity } from 'src/admin/admin-log.entity';
import { NotificationsService } from 'src/notifications/notifications.service';
import { NotificationType } from 'src/utils/enums/notification.enum';
import { CommissionInvoiceStatus } from 'src/utils/enums/commissionInvoiceStatus.enum';
import {
  COMMISSION_DUE_DAYS,
  COMMISSION_RATE_PERCENT,
  commissionPayInstructions,
  commissionPayOwner,
  commissionStartAt,
  isCommissionEnabled,
} from './commission.config';
import {
  BlockState,
  EarningRow,
  InvoiceLike,
  blockFrom,
  blockMessage,
  commissionFor,
  planInvoices,
} from './commission.calc';
import { COMMISSION_TIMEZONE, dayLabelAr, isValidPeriod, periodLabelAr, periodOf } from './commission-period';

const OPEN_STATUSES = [CommissionInvoiceStatus.PENDING, CommissionInvoiceStatus.SUBMITTED];

const STATUS_LABELS: Record<CommissionInvoiceStatus, string> = {
  [CommissionInvoiceStatus.PENDING]: 'مستحقة',
  [CommissionInvoiceStatus.SUBMITTED]: 'في انتظار تأكيد الدفع',
  [CommissionInvoiceStatus.PAID]: 'مدفوعة',
  [CommissionInvoiceStatus.FREE]: 'شهر مجاني',
  [CommissionInvoiceStatus.VOID]: 'ملغية',
};

function cleanNote(value: unknown): string | null {
  const text = String(value ?? '').trim().slice(0, 300);
  return text || null;
}

/**
 * Platform commission: 10% of what each teacher earns in a month, first month free.
 *
 * The money never passes through the platform (a student transfers straight to his teacher), so the
 * platform cannot deduct its cut: it works out what the teacher owes, tells him, and takes his transfer.
 * Everything here does nothing at all unless COMMISSION_ENABLED is true.
 */
@Injectable()
export class CommissionService {
  constructor(
    @InjectRepository(CommissionInvoiceEntity) private readonly invoices: Repository<CommissionInvoiceEntity>,
    @InjectRepository(AdminLogEntity) private readonly logs: Repository<AdminLogEntity>,
    private readonly dataSource: DataSource,
    private readonly notifications: NotificationsService,
  ) {}

  public enabled(): boolean {
    return isCommissionEnabled();
  }

  /** with the flag off the feature does not exist as far as the API is concerned */
  private assertEnabled(): void {
    if (!this.enabled()) throw new NotFoundException('Not Found');
  }

  /**
   * One row per teacher and month: what he was paid that month (accepted transfers only).
   * The month is the Cairo month of the moment the transfer was accepted, not of the moment the
   * student sent the receipt, and not a UTC month. When COMMISSION_START_AT is set, transfers
   * accepted before it are left out, so the calculation never reaches back before the start date.
   */
  private async earningRows(): Promise<EarningRow[]> {
    const start = commissionStartAt();
    const params: (string | Date)[] = [COMMISSION_TIMEZONE];
    let startFilter = '';
    if (start) {
      params.push(start.toISOString());
      startFilter = `AND p."paidAt" >= $2::timestamptz`;
    }
    // course sales and book sales are both the teacher's money: the two kinds of accepted transfer are
    // added up in the same month, so a book sold counts for the platform's 10% exactly like a course sold
    const rows: any[] = await this.dataSource.query(
      `SELECT t."teacherId", t."period", SUM(t."earnings")::int AS "earnings"
         FROM (
           SELECT c."instractorId" AS "teacherId",
                  to_char(date_trunc('month', p."paidAt" AT TIME ZONE $1::text), 'YYYY-MM') AS "period",
                  p.amount AS "earnings"
             FROM purchase p
             JOIN courses c ON c.id = p."courseId"
            WHERE p.status = 'PAID'
              AND p."paidAt" IS NOT NULL
              AND c."instractorId" IS NOT NULL
              ${startFilter}
           UNION ALL
           SELECT b."teacherId",
                  to_char(date_trunc('month', bp."paidAt" AT TIME ZONE $1::text), 'YYYY-MM'),
                  bp.amount
             FROM book_purchase bp
             JOIN books b ON b.id = bp."bookId"
            WHERE bp.status = 'PAID'
              AND bp."paidAt" IS NOT NULL
              AND b."teacherId" IS NOT NULL
              ${startFilter.replace(/p\./g, 'bp.')}
         ) t
        GROUP BY 1, 2`,
      params,
    );
    return rows.map((row) => ({
      teacherId: Number(row.teacherId),
      period: String(row.period),
      earnings: Number(row.earnings),
    }));
  }

  private toInvoiceLike(invoice: CommissionInvoiceEntity): InvoiceLike {
    return {
      id: invoice.id,
      teacherId: invoice.teacherId,
      period: invoice.period,
      earnings: invoice.earnings,
      amount: invoice.amount,
      status: invoice.status,
      dueAt: invoice.dueAt,
    };
  }

  /**
   * Work out every month that has ended and store what changed. Safe to run as often as you like:
   * a month already paid or already free is left exactly as it was recorded.
   */
  public async sync(now: Date = new Date()) {
    if (!this.enabled()) return { enabled: false, created: 0, updated: 0, voided: 0, notified: 0 };
    const rows = await this.earningRows();
    const stored = await this.invoices.find();
    const plans = planInvoices(rows, stored.map((invoice) => this.toInvoiceLike(invoice)), now);

    let created = 0;
    let updated = 0;
    let voided = 0;
    let notified = 0;
    for (const plan of plans) {
      try {
        if (plan.kind === 'create') {
          const saved = await this.invoices.save(
            this.invoices.create({
              teacherId: plan.teacherId,
              period: plan.period,
              earnings: plan.earnings,
              amount: plan.amount,
              ratePercent: COMMISSION_RATE_PERCENT,
              status: plan.status,
              dueAt: plan.dueAt,
            }),
          );
          created++;
          if (plan.notify) {
            await this.tellTeacher(saved);
            notified++;
          }
        } else if (plan.kind === 'update' && plan.id != null) {
          await this.invoices.update(plan.id, {
            earnings: plan.earnings,
            amount: plan.amount,
            status: plan.status,
            dueAt: plan.dueAt,
          });
          updated++;
          if (plan.notify) {
            const fresh = await this.invoices.findOne({ where: { id: plan.id } });
            if (fresh) {
              await this.tellTeacher(fresh);
              notified++;
            }
          }
        } else if (plan.id != null) {
          await this.invoices.update(plan.id, {
            earnings: 0,
            amount: 0,
            status: CommissionInvoiceStatus.VOID,
          });
          voided++;
        }
      } catch (error) {
        // two runs at the same moment: the one-per-teacher-per-month rule settles it, the other run wrote the row
        if (error instanceof QueryFailedError && (error as any).driverError?.code === '23505') continue;
        throw error;
      }
    }
    return { enabled: true, created, updated, voided, notified };
  }

  /** tell the teacher what he owes; a notification problem never undoes the invoice */
  private async tellTeacher(invoice: CommissionInvoiceEntity): Promise<void> {
    try {
      const due = invoice.dueAt ? `، آخر موعد للدفع ${dayLabelAr(invoice.dueAt)}` : '';
      await this.notifications.creatNotification(
        invoice.id,
        invoice.teacherId,
        'مستحقات المنصة',
        `عليك ${invoice.amount} جنيه مستحقات المنصة عن ${periodLabelAr(invoice.period)}${due}. ` +
          'تقدر تشوف التفاصيل وتدفعها من صفحة "مستحقات المنصة".',
        NotificationType.SYSTEM,
      );
    } catch (e) {
      console.error('commission notification failed', e);
    }
  }

  /**
   * What this teacher owes: the months, how to pay, and whether adding courses is blocked right now.
   * Read only: opening the page never writes an invoice and never tells anyone anything. The month-end
   * run (POST /api/admin/commission/run) is the only thing that writes.
   */
  public async teacherOverview(teacherId: number, now: Date = new Date()) {
    if (!this.enabled()) return { enabled: false };

    const stored = await this.invoices.find({ where: { teacherId }, order: { period: 'DESC' } });
    const mine = (await this.earningRows()).filter((row) => row.teacherId === teacherId);
    const runningPeriod = periodOf(now);
    const running = mine.find((row) => row.period === runningPeriod)?.earnings ?? 0;
    const firstMonth = mine.length ? mine.map((row) => row.period).sort()[0] : null;
    const freeMonth = running > 0 && firstMonth === runningPeriod;

    const open = stored.filter((invoice) => OPEN_STATUSES.includes(invoice.status) && invoice.amount > 0);
    const state = blockFrom(
      open.map((invoice) => ({ period: invoice.period, amount: invoice.amount, status: invoice.status, dueAt: invoice.dueAt })),
      now,
    );

    return {
      enabled: true,
      ratePercent: COMMISSION_RATE_PERCENT,
      dueDays: COMMISSION_DUE_DAYS,
      currency: 'EGP',
      timeZone: COMMISSION_TIMEZONE,
      pay: commissionPayInstructions(),
      payOwner: commissionPayOwner(),
      current: {
        period: runningPeriod,
        label: periodLabelAr(runningPeriod),
        earnings: running,
        freeMonth,
        estimatedAmount: freeMonth ? 0 : commissionFor(running),
      },
      invoices: stored.map((invoice) => this.viewInvoice(invoice)),
      totals: {
        outstanding: open.reduce((sum, invoice) => sum + invoice.amount, 0),
        awaitingReview: open
          .filter((invoice) => invoice.status === CommissionInvoiceStatus.SUBMITTED)
          .reduce((sum, invoice) => sum + invoice.amount, 0),
        paid: stored
          .filter((invoice) => invoice.status === CommissionInvoiceStatus.PAID)
          .reduce((sum, invoice) => sum + invoice.amount, 0),
      },
      block: {
        ...state,
        dueLabel: state.dueAt ? dayLabelAr(state.dueAt) : null,
        nextDueLabel: state.nextDueAt ? dayLabelAr(state.nextDueAt) : null,
        monthLabels: state.months.map((period) => periodLabelAr(period)),
        message: state.blocked ? blockMessage(state) : null,
      },
    };
  }

  private viewInvoice(invoice: CommissionInvoiceEntity) {
    return {
      id: invoice.id,
      period: invoice.period,
      periodLabel: periodLabelAr(invoice.period),
      earnings: invoice.earnings,
      amount: invoice.amount,
      ratePercent: invoice.ratePercent,
      status: invoice.status,
      statusLabel: STATUS_LABELS[invoice.status] ?? invoice.status,
      dueAt: invoice.dueAt,
      dueLabel: invoice.dueAt ? dayLabelAr(invoice.dueAt) : null,
      paidAt: invoice.paidAt,
      submittedAt: invoice.submittedAt,
      teacherNote: invoice.teacherNote,
      adminNote: invoice.adminNote,
      // the teacher can say he paid while there is something to pay and nobody has confirmed it yet
      canSubmit:
        invoice.amount > 0 &&
        (invoice.status === CommissionInvoiceStatus.PENDING || invoice.status === CommissionInvoiceStatus.SUBMITTED),
    };
  }

  /** The teacher says he transferred the money, with the reference he typed. The admin still confirms it. */
  public async markSubmitted(teacherId: number, invoiceId: number, note?: string) {
    this.assertEnabled();
    const invoice = await this.invoices.findOne({ where: { id: invoiceId, teacherId } });
    if (!invoice) throw new NotFoundException('المستحقات غير موجودة');
    if (invoice.status === CommissionInvoiceStatus.PAID) throw new BadRequestException('المستحقات مسددة بالفعل');
    if (invoice.status === CommissionInvoiceStatus.FREE || invoice.status === CommissionInvoiceStatus.VOID || invoice.amount <= 0) {
      throw new BadRequestException('مفيش مستحقات على الشهر ده');
    }
    await this.invoices.update(invoice.id, {
      status: CommissionInvoiceStatus.SUBMITTED,
      submittedAt: new Date(),
      teacherNote: cleanNote(note),
    });
    return { message: 'وصلنا إشعار الدفع، وفي انتظار تأكيد الإدارة' };
  }

  /**
   * Is adding a course or a lesson allowed right now? Throws the teacher-facing message when a
   * month is past its due date and still unpaid; does nothing at all while the flag is off.
   */
  public async assertCanAddContent(teacherId: number, now: Date = new Date()): Promise<void> {
    if (!this.enabled()) return;
    const state = await this.blockState(teacherId, now);
    if (!state.blocked) return;
    throw new ForbiddenException(blockMessage(state));
  }

  public async blockState(teacherId: number, now: Date = new Date()): Promise<BlockState> {
    if (!this.enabled()) {
      return { blocked: false, amount: 0, months: [], dueAt: null, awaitingAdmin: false, nextDueAt: null };
    }
    const open = await this.invoices.find({ where: { teacherId, status: In(OPEN_STATUSES) } });
    return blockFrom(
      open.map((invoice) => ({ period: invoice.period, amount: invoice.amount, status: invoice.status, dueAt: invoice.dueAt })),
      now,
    );
  }

  /**
   * What the month-end run would do, without doing any of it: nothing is written and no teacher is
   * told anything. The admin reads this first and then decides whether to press the run.
   */
  public async preview(now: Date = new Date()) {
    this.assertEnabled();
    const start = commissionStartAt();
    const rows = await this.earningRows();
    const stored = await this.invoices.find();
    const plans = planInvoices(rows, stored.map((invoice) => this.toInvoiceLike(invoice)), now);
    return {
      enabled: true,
      startAt: start ? start.toISOString() : null,
      ratePercent: COMMISSION_RATE_PERCENT,
      plans: plans.map((plan) => ({
        kind: plan.kind,
        id: plan.id ?? null,
        teacherId: plan.teacherId,
        period: plan.period,
        earnings: plan.earnings,
        amount: plan.amount,
        status: plan.status,
        dueAt: plan.dueAt ? plan.dueAt.toISOString() : null,
        notify: plan.notify,
      })),
    };
  }

  // ------------------------------------------------------------------ admin

  /**
   * Every teacher's invoice for one month (or the newest ones), with what is still owed.
   * Read only, like the teacher's page: the month-end run is the only writer.
   */
  public async adminList(period: string | undefined, now: Date = new Date()) {
    this.assertEnabled();
    const filter = period && isValidPeriod(period) ? { period } : {};
    const stored = await this.invoices.find({ where: filter, order: { period: 'DESC', id: 'DESC' }, take: 500 });

    const teacherIds = [...new Set(stored.map((invoice) => invoice.teacherId))];
    const teachers: { id: number; fullName: string; email: string }[] = teacherIds.length
      ? await this.dataSource.query(`SELECT id, "fullName", email FROM users WHERE id = ANY($1::int[])`, [teacherIds])
      : [];
    const names = new Map(teachers.map((teacher) => [teacher.id, teacher]));

    // what the calculation says today, so a settled month that has since grown is visible
    const rows = await this.earningRows();
    const expected = new Map(planInvoices(rows, [], now).map((plan) => [`${plan.teacherId}|${plan.period}`, plan.amount]));

    const invoices = stored.map((invoice) => {
      const recalculated = expected.get(`${invoice.teacherId}|${invoice.period}`) ?? 0;
      const teacher = names.get(invoice.teacherId);
      return {
        ...this.viewInvoice(invoice),
        teacherId: invoice.teacherId,
        teacherName: teacher?.fullName ?? null,
        teacherEmail: teacher?.email ?? null,
        markedPaidById: invoice.markedPaidById,
        // only for a settled month: the money is already in, so the difference is a decision for the admin
        drift:
          invoice.status === CommissionInvoiceStatus.PAID && recalculated !== invoice.amount
            ? { recorded: invoice.amount, recalculated }
            : null,
      };
    });

    const unpaid = invoices.filter((invoice) => invoice.status === CommissionInvoiceStatus.PENDING);
    const submitted = invoices.filter((invoice) => invoice.status === CommissionInvoiceStatus.SUBMITTED);
    const paid = invoices.filter((invoice) => invoice.status === CommissionInvoiceStatus.PAID);

    return {
      enabled: true,
      period: period && isValidPeriod(period) ? period : null,
      ratePercent: COMMISSION_RATE_PERCENT,
      totals: {
        outstanding: [...unpaid, ...submitted].reduce((sum, invoice) => sum + invoice.amount, 0),
        pendingAmount: unpaid.reduce((sum, invoice) => sum + invoice.amount, 0),
        submittedAmount: submitted.reduce((sum, invoice) => sum + invoice.amount, 0),
        paidAmount: paid.reduce((sum, invoice) => sum + invoice.amount, 0),
        pending: unpaid.length,
        submitted: submitted.length,
        paid: paid.length,
        free: invoices.filter((invoice) => invoice.status === CommissionInvoiceStatus.FREE).length,
      },
      invoices,
    };
  }

  /** The admin confirms a transfer (or takes back a wrong confirmation). */
  public async adminSetStatus(invoiceId: number, status: 'paid' | 'pending', adminId: number, note?: string) {
    this.assertEnabled();
    const invoice = await this.invoices.findOne({ where: { id: invoiceId } });
    if (!invoice) throw new NotFoundException('المستحقات غير موجودة');

    if (status === 'paid') {
      if (invoice.status === CommissionInvoiceStatus.FREE || invoice.status === CommissionInvoiceStatus.VOID) {
        throw new BadRequestException('الشهر ده ملوش مستحقات');
      }
      if (invoice.status === CommissionInvoiceStatus.PAID) return { message: 'المستحقات مسددة بالفعل' };
      await this.invoices.update(invoice.id, {
        status: CommissionInvoiceStatus.PAID,
        paidAt: new Date(),
        markedPaidById: adminId,
        adminNote: cleanNote(note),
      });
      await this.log(adminId, 'commission.mark-paid', invoice.id, `teacher ${invoice.teacherId} ${invoice.period} ${invoice.amount}`);
      try {
        await this.notifications.creatNotification(
          invoice.id,
          invoice.teacherId,
          'تم تأكيد مستحقات المنصة',
          `اتأكد دفع ${invoice.amount} جنيه عن ${periodLabelAr(invoice.period)}. تقدر تضيف كورسات ودروس جديدة عادي.`,
          NotificationType.SYSTEM,
        );
      } catch (e) {
        console.error('commission notification failed', e);
      }
      return { message: 'تم تسجيل المستحقات كمدفوعة' };
    }

    if (invoice.status !== CommissionInvoiceStatus.PAID) throw new BadRequestException('المستحقات مش مسددة عشان ترجعها');
    await this.invoices.update(invoice.id, {
      status: CommissionInvoiceStatus.PENDING,
      paidAt: null,
      markedPaidById: null,
      adminNote: cleanNote(note),
    });
    await this.log(adminId, 'commission.reopen', invoice.id, `teacher ${invoice.teacherId} ${invoice.period}`);
    return { message: 'رجعت المستحقات لمستحقة تاني' };
  }

  /** record what the admin did; a logging problem never undoes the action */
  private async log(adminId: number, action: string, targetId: number | null, details?: string) {
    try {
      await this.logs.save(
        this.logs.create({
          adminId,
          action,
          targetType: 'commission_invoice',
          targetId,
          details: details ? details.slice(0, 500) : null,
        }),
      );
    } catch (e) {
      console.error('admin log failed', e);
    }
  }
}
