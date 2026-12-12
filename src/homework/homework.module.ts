import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { HomeworkEntity } from './homework.entity';
import { HomeworkSubmissionEntity } from './homework-submission.entity';
import { LessonsEntity } from 'src/lesson/lessons.entity';
import { CourseEntity } from 'src/course/course.entity';
import { EnrollmentEntity } from 'src/enrollment/enrollment.entity';
import { HomeworkController } from './homework.controller';
import { HomeworkService } from './homework.service';
import { CommonModule } from 'src/common/common.module';
import { CloudinaryModule } from 'src/common/cloudinary/cloudinary.module';
import { NotificationsModule } from 'src/notifications/notifications.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([HomeworkEntity, HomeworkSubmissionEntity, LessonsEntity, CourseEntity, EnrollmentEntity]),
    CommonModule,
    CloudinaryModule,
    NotificationsModule,
  ],
  controllers: [HomeworkController],
  providers: [HomeworkService],
})
export class HomeworkModule {}
