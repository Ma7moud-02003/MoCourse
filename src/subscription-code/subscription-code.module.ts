import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommonModule } from 'src/common/common.module';
import { CourseEntity } from 'src/course/course.entity';
import { EnrollmentEntity } from 'src/enrollment/enrollment.entity';
import { NotificationsModule } from 'src/notifications/notifications.module';
import { PurchaseEntity } from 'src/Purchase/purchase.entity';
import { UserEntity } from 'src/User/user.entity';
import { SubscriptionCodeAttemptEntity } from './code-attempt.entity';
import { SubscriptionCodeController } from './subscription-code.controller';
import { SubscriptionCodeEntity } from './subscription-code.entity';
import { SubscriptionCodeService } from './subscription-code.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      SubscriptionCodeEntity,
      SubscriptionCodeAttemptEntity,
      CourseEntity,
      EnrollmentEntity,
      PurchaseEntity,
      UserEntity,
    ]),
    CommonModule,
    NotificationsModule,
  ],
  controllers: [SubscriptionCodeController],
  providers: [SubscriptionCodeService],
  exports: [SubscriptionCodeService],
})
export class SubscriptionCodeModule {}
