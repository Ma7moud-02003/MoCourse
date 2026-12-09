import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Roleguard } from 'src/common/Guards/role.guard';
import { Roles } from 'src/common/Decorators/role.decorator';
import { Payload } from 'src/common/Decorators/payload.decorator';
import * as paylodType from 'src/utils/types/paylod.type';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { HomeworkService } from './homework.service';
import {
  CreateHomeworkDto,
  ReviewSubmissionDto,
  SubmitHomeworkDto,
  UpdateHomeworkDto,
} from './dtos/homework.dto';

// الواجب: the teacher writes it on a lesson and corrects what the students hand in.
@Controller('api/homework')
export class HomeworkController {
  constructor(private readonly homeworkService: HomeworkService) {}

  // ---- the teacher ----

  @Post('')
  @Roles(UserRoles.ADMIN, UserRoles.INSTRACTOR)
  @UseGuards(AuthGuard, Roleguard)
  create(@Body() body: CreateHomeworkDto, @Payload() payload: paylodType.PayloadType) {
    return this.homeworkService.create(payload.id, payload.role, body);
  }

  @Get('course/:courseId')
  @Roles(UserRoles.ADMIN, UserRoles.INSTRACTOR)
  @UseGuards(AuthGuard, Roleguard)
  listForCourse(@Param('courseId', ParseIntPipe) courseId: number, @Payload() payload: paylodType.PayloadType) {
    return this.homeworkService.listForCourse(payload.id, payload.role, courseId);
  }

  // ---- the student (the service checks that he is in the course) ----

  @Get('lesson/:lessonId')
  @UseGuards(AuthGuard)
  listForLesson(@Param('lessonId', ParseIntPipe) lessonId: number, @Payload() payload: paylodType.PayloadType) {
    return this.homeworkService.listForLesson(payload.id, lessonId);
  }

  // "واجباتي": every homework in the courses he is in, newest first
  @Get('mine')
  @UseGuards(AuthGuard)
  listMine(@Payload() payload: paylodType.PayloadType) {
    return this.homeworkService.listForStudent(payload.id);
  }

  @Post(':id/submission')
  @UseGuards(AuthGuard)
  submit(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: SubmitHomeworkDto,
    @Payload() payload: paylodType.PayloadType,
  ) {
    return this.homeworkService.submit(payload.id, id, body);
  }

  // one homework as the student sees it, with his own solution
  @Get(':id/mine')
  @UseGuards(AuthGuard)
  getForStudent(@Param('id', ParseIntPipe) id: number, @Payload() payload: paylodType.PayloadType) {
    return this.homeworkService.getForStudent(payload.id, id);
  }

  // ---- the teacher, one homework ----

  @Get(':id')
  @Roles(UserRoles.ADMIN, UserRoles.INSTRACTOR)
  @UseGuards(AuthGuard, Roleguard)
  getForTeacher(@Param('id', ParseIntPipe) id: number, @Payload() payload: paylodType.PayloadType) {
    return this.homeworkService.getForTeacher(payload.id, payload.role, id);
  }

  @Patch(':id')
  @Roles(UserRoles.ADMIN, UserRoles.INSTRACTOR)
  @UseGuards(AuthGuard, Roleguard)
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateHomeworkDto,
    @Payload() payload: paylodType.PayloadType,
  ) {
    return this.homeworkService.update(payload.id, payload.role, id, body);
  }

  @Delete(':id')
  @Roles(UserRoles.ADMIN, UserRoles.INSTRACTOR)
  @UseGuards(AuthGuard, Roleguard)
  remove(@Param('id', ParseIntPipe) id: number, @Payload() payload: paylodType.PayloadType) {
    return this.homeworkService.remove(payload.id, payload.role, id);
  }

  @Post(':id/review')
  @Roles(UserRoles.ADMIN, UserRoles.INSTRACTOR)
  @UseGuards(AuthGuard, Roleguard)
  review(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: ReviewSubmissionDto,
    @Payload() payload: paylodType.PayloadType,
  ) {
    return this.homeworkService.review(payload.id, payload.role, id, body);
  }
}
