import { Controller, Get, Headers, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { InvoiceReminderService } from './invoice-reminder.service';

/**
 * The daily cron job (see `crons` in vercel.json). Vercel calls it once a day and sends
 * `Authorization: Bearer <CRON_SECRET>` when CRON_SECRET is set on the project.
 *
 * No login is involved, so the shared secret is the only thing standing between the internet and a
 * reminder run. With CRON_SECRET missing the route answers 503 instead of running unauthenticated,
 * and the reminder simply does not go out that day.
 */
@Controller('api/cron')
export class CronController {
  constructor(private readonly reminder: InvoiceReminderService) {}

  @Get('invoice-reminder')
  invoiceReminder(@Headers('authorization') authorization?: string) {
    const secret = String(process.env.CRON_SECRET ?? '').trim();
    if (!secret) throw new ServiceUnavailableException('CRON_SECRET is not set');
    if (authorization !== `Bearer ${secret}`) throw new UnauthorizedException();
    return this.reminder.run();
  }
}
