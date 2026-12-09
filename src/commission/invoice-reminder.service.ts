import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { NotificationsService } from 'src/notifications/notifications.service';
import { NotificationType } from 'src/utils/enums/notification.enum';
import { CommissionInvoiceStatus } from 'src/utils/enums/commissionInvoiceStatus.enum';
import { CommissionInvoiceEntity } from './commission-invoice.entity';
import {
  COMMISSION_REMINDER_DAYS,
  COMMISSION_REMINDER_QUIET_HOURS,
  isCommissionEnabled,
} from './commission.config';
import { dayLabelAr, periodLabelAr } from './commission-period';

const DAY_MS = 24 * 60 * 60 * 1000;

export type ReminderRun = { enabled: boolean; reminded: number; skipped?: string };

/**
 * The teacher's monthly reminder: a notification a few days before his platform invoice is due.
 *
 * There is no student subscription with an end date on MoCourse: a student buys a course or a unit once
 * and keeps it. The only monthly cycle on the platform is what a teacher owes the platform, so that is
 * the one thing this reminds about.
 *
 * It runs from one daily cron job (GET /api/cron/invoice-reminder, scheduled in vercel.json) and:
 *   - does nothing at all while COMMISSION_ENABLED is not true;
 *   - never creates or recalculates an invoice: the month-end run is still the admin's
 *     (POST /api/admin/commission/run). No invoice, no reminder;
 *   - reminds about invoices that are still unpaid (PENDING) and fall due within the next few days;
 *   - writes `remindedAt`, so a re-run the same day sends nothing twice.
 */
@Injectable()
export class InvoiceReminderService {
  private readonly logger = new Logger(InvoiceReminderService.name);

  constructor(
    @InjectRepository(CommissionInvoiceEntity)
    private readonly invoices: Repository<CommissionInvoiceEntity>,
    private readonly notifications: NotificationsService,
  ) {}

  public async run(now: Date = new Date()): Promise<ReminderRun> {
    if (!isCommissionEnabled()) return { enabled: false, reminded: 0, skipped: 'commission-off' };

    const until = new Date(now.getTime() + COMMISSION_REMINDER_DAYS * DAY_MS);
    let due: CommissionInvoiceEntity[];
    try {
      due = await this.invoices.find({ where: { status: CommissionInvoiceStatus.PENDING } });
    } catch (err) {
      this.logger.error(`could not read invoices: ${String(err)}`);
      return { enabled: true, reminded: 0, skipped: 'read-failed' };
    }

    let reminded = 0;
    for (const invoice of due) {
      if (invoice.status !== CommissionInvoiceStatus.PENDING) continue;
      if (invoice.amount <= 0 || !invoice.dueAt) continue;
      const dueAt = invoice.dueAt.getTime();
      if (dueAt <= now.getTime() || dueAt > until.getTime()) continue;
      if (this.recentlyReminded(invoice.remindedAt, now)) continue;

      try {
        await this.notifications.creatNotification(
          invoice.id,
          invoice.teacherId,
          'مستحقات المنصة قرّبت',
          this.message(invoice, now),
          NotificationType.COMMISSION,
        );
        await this.invoices.update(invoice.id, { remindedAt: now });
        reminded++;
      } catch (err) {
        // one teacher's reminder must not stop the others
        this.logger.warn(`reminder for invoice ${invoice.id} failed: ${String(err)}`);
      }
    }
    return { enabled: true, reminded };
  }

  /** The words the teacher reads, in the same voice as the rest of the platform. */
  public message(invoice: CommissionInvoiceEntity, now: Date): string {
    const days = Math.max(1, Math.ceil((invoice.dueAt!.getTime() - now.getTime()) / DAY_MS));
    const amount = `${invoice.amount} جنيه مستحقات المنصة عن ${periodLabelAr(invoice.period)}`;
    const date = dayLabelAr(invoice.dueAt!);
    const head =
      days === 1
        ? `بكرة (${date}) آخر ميعاد لدفع ${amount}.`
        : days === 2
          ? `فاضل يومين (آخر ميعاد ${date}) على دفع ${amount}.`
          : `فاضل ${days} أيام (آخر ميعاد ${date}) على دفع ${amount}.`;
    return `${head} الدفع من صفحة "مستحقات المنصة".`;
  }

  private recentlyReminded(remindedAt: Date | null, now: Date): boolean {
    if (!remindedAt) return false;
    return now.getTime() - remindedAt.getTime() < COMMISSION_REMINDER_QUIET_HOURS * 60 * 60 * 1000;
  }
}
