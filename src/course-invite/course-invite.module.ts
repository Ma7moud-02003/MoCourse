import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommonModule } from 'src/common/common.module';
import { MailService } from 'src/common/mail.service';
import { CourseEntity } from 'src/course/course.entity';
import { EnrollmentEntity } from 'src/enrollment/enrollment.entity';
import { NotificationsModule } from 'src/notifications/notifications.module';
import { UserEntity } from 'src/User/user.entity';
import { CourseInviteController } from './course-invite.controller';
import { CourseInviteEntity } from './course-invite.entity';
import { CourseInviteService } from './course-invite.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([CourseInviteEntity, CourseEntity, UserEntity, EnrollmentEntity]),
    CommonModule,
    NotificationsModule,
  ],
  controllers: [CourseInviteController],
  providers: [CourseInviteService, MailService],
  exports: [CourseInviteService],
})
export class CourseInviteModule {}
