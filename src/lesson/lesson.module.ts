import { BunnyModule } from 'src/common/bunny/bunny.module';
import { forwardRef, Module } from '@nestjs/common';
import { LessonController } from './lesson.controller';
import { LessonService } from './lesson.service';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LessonsEntity } from './lessons.entity';
import { CommonModule } from 'src/common/common.module';
import { SectionModule } from 'src/section/section.module';
import { CourseModule } from 'src/course/course.module';
import { CloudinaryModule } from 'src/common/cloudinary/cloudinary.module';
import { EnrollmentModule } from 'src/enrollment/enrollment.module';
import { CommissionModule } from 'src/commission/commission.module';

@Module({
  controllers: [LessonController],
  providers: [LessonService],
    imports:[TypeOrmModule.forFeature([LessonsEntity]),CommonModule,SectionModule,
    forwardRef(()=>CourseModule),CloudinaryModule,BunnyModule,EnrollmentModule,CommissionModule],
    exports:[LessonService]
  
})
export class LessonModule {}
