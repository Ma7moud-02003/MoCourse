import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Payload } from 'src/common/Decorators/payload.decorator';
import * as paylodType from 'src/utils/types/paylod.type';
import { LessonNotesService } from './lesson-notes.service';
import { CreateNoteDto, UpdateNoteDto } from './dto/note.dto';

/** A student's private notes on lessons. Every route reads only the logged-in student's own notes. */
@Controller('api/lesson-notes')
@UseGuards(AuthGuard)
export class LessonNotesController {
  constructor(private readonly notes: LessonNotesService) {}

  // all of my notes, optionally for one course
  @Get('mine')
  mine(@Payload() payload: paylodType.PayloadType, @Query('courseId') courseId?: string) {
    const id = courseId && /^\d+$/.test(courseId) ? Number(courseId) : undefined;
    return this.notes.mine(payload.id, id);
  }

  @Get('lesson/:lessonId')
  forLesson(@Param('lessonId', ParseIntPipe) lessonId: number, @Payload() payload: paylodType.PayloadType) {
    return this.notes.forLesson(lessonId, payload.id);
  }

  @Post('lesson/:lessonId')
  create(
    @Param('lessonId', ParseIntPipe) lessonId: number,
    @Body() dto: CreateNoteDto,
    @Payload() payload: paylodType.PayloadType,
  ) {
    return this.notes.create(lessonId, payload.id, dto.body, dto.second);
  }

  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: UpdateNoteDto, @Payload() payload: paylodType.PayloadType) {
    return this.notes.update(id, payload.id, dto.body);
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number, @Payload() payload: paylodType.PayloadType) {
    return this.notes.remove(id, payload.id);
  }
}
