import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommonModule } from 'src/common/common.module';
import { ProgressModule } from 'src/progress/progress.module';
import { LessonNoteEntity } from './lesson-note.entity';
import { LessonNotesController } from './lesson-notes.controller';
import { LessonNotesService } from './lesson-notes.service';

@Module({
  imports: [TypeOrmModule.forFeature([LessonNoteEntity]), CommonModule, ProgressModule],
  controllers: [LessonNotesController],
  providers: [LessonNotesService],
})
export class LessonNotesModule {}
