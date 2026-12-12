import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Payload } from 'src/common/Decorators/payload.decorator';
import * as paylodType from 'src/utils/types/paylod.type';
import { CommunityBodyDto } from './dto/ask.dto';
import { LessonCommunityService } from './lesson-community.service';

/**
 * The community under a lesson: a student asks, a classmate or the teacher answers.
 * Every route checks the lesson's course: enrolled students (not suspended), the teacher, his assistants.
 */
@Controller('api/lesson-community')
@UseGuards(AuthGuard)
export class LessonCommunityController {
  constructor(private readonly community: LessonCommunityService) {}

  // the teacher's own view: newest questions across every course he teaches
  @Get('mine')
  mine(@Payload() payload: paylodType.PayloadType) {
    return this.community.mine(payload.id, payload.role);
  }

  @Get('lesson/:lessonId')
  thread(@Param('lessonId', ParseIntPipe) lessonId: number, @Payload() payload: paylodType.PayloadType) {
    return this.community.forLesson(lessonId, payload.id, payload.role);
  }

  @Post('lesson/:lessonId')
  ask(
    @Param('lessonId', ParseIntPipe) lessonId: number,
    @Body() dto: CommunityBodyDto,
    @Payload() payload: paylodType.PayloadType,
  ) {
    return this.community.ask(lessonId, payload.id, payload.role, dto.body);
  }

  @Post(':id/answer')
  answer(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CommunityBodyDto,
    @Payload() payload: paylodType.PayloadType,
  ) {
    return this.community.answer(id, payload.id, payload.role, dto.body);
  }

  @Delete(':id')
  remove(@Param('id', ParseIntPipe) id: number, @Payload() payload: paylodType.PayloadType) {
    return this.community.remove(id, payload.id, payload.role);
  }
}
