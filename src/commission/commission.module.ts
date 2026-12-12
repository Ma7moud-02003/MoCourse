import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommonModule } from 'src/common/common.module';
import { NotificationsModule } from 'src/notifications/notifications.module';
import { AdminLogEntity } from 'src/admin/admin-log.entity';
import { CommissionInvoiceEntity } from './commission-invoice.entity';
import { CommissionService } from './commission.service';
import { CommissionController } from './commission.controller';
import { CommissionAdminController } from './commission-admin.controller';
import { CommissionStatusController } from './commission-status.controller';
import { InvoiceReminderService } from './invoice-reminder.service';
import { CronController } from './invoice-reminder.controller';

@Module({
  imports: [TypeOrmModule.forFeature([CommissionInvoiceEntity, AdminLogEntity]), CommonModule, NotificationsModule],
  // CronController is the daily reminder job's door (GET /api/cron/invoice-reminder, vercel.json)
  controllers: [CommissionController, CommissionAdminController, CommissionStatusController, CronController],
  providers: [CommissionService, InvoiceReminderService],
  exports: [CommissionService],
})
export class CommissionModule {}
