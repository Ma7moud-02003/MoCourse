import { Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommonModule } from 'src/common/common.module';
import { NotificationEntity } from './notification.entity';
import { PushModule } from 'src/push/push.module';

@Module({
  // PushModule: every in-app notification is also sent to the user's phone (src/push)
  imports:[TypeOrmModule.forFeature([NotificationEntity]),CommonModule,PushModule],
  controllers: [NotificationsController],
  providers: [NotificationsService],
  exports:[NotificationsService]
})
export class NotificationsModule {}
