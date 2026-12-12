import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommonModule } from 'src/common/common.module';
import { LessonQuestionEntity } from './lesson-question.entity';
import { LessonCommunityController } from './lesson-community.controller';
import { LessonCommunityService } from './lesson-community.service';

@Module({
  imports: [TypeOrmModule.forFeature([LessonQuestionEntity]), CommonModule],
  controllers: [LessonCommunityController],
  providers: [LessonCommunityService],
})
export class LessonCommunityModule {}
