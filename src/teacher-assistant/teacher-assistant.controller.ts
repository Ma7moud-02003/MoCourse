import { Body, Controller, Delete, Get, Param, ParseIntPipe, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Roleguard } from 'src/common/Guards/role.guard';
import { Roles } from 'src/common/Decorators/role.decorator';
import { Payload } from 'src/common/Decorators/payload.decorator';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import * as payloadType from 'src/utils/types/paylod.type';
import { TeacherAssistantService } from './teacher-assistant.service';
import { AddAssistantDto } from './dtos/add-assistant.dto';

@Controller('api/assistant')
export class TeacherAssistantController {
  constructor(private svc: TeacherAssistantService) {}

  // ---- the teacher manages his assistants ----
  @Post()
  @Roles(UserRoles.INSTRACTOR)
  @UseGuards(AuthGuard, Roleguard)
  add(@Body() body: AddAssistantDto, @Payload() payload: payloadType.PayloadType) {
    return this.svc.add(payload.id, body.email);
  }

  @Get()
  @Roles(UserRoles.INSTRACTOR)
  @UseGuards(AuthGuard, Roleguard)
  list(@Payload() payload: payloadType.PayloadType) {
    return this.svc.list(payload.id);
  }

  // ---- the assistant's own area (declared before ':assistantId' routes so 'me' and 'students' match first) ----
  @Get('me')
  @Roles(UserRoles.STUDENT, UserRoles.ASSISTANT)
  @UseGuards(AuthGuard, Roleguard)
  me(@Payload() payload: payloadType.PayloadType) {
    return this.svc.myTeacher(payload.id);
  }

  @Get('students')
  @Roles(UserRoles.STUDENT, UserRoles.ASSISTANT)
  @UseGuards(AuthGuard, Roleguard)
  async students(@Payload() payload: payloadType.PayloadType) {
    return this.svc.listStudents(await this.svc.resolveTeacherId(payload));
  }

  @Get('students/:studentId')
  @Roles(UserRoles.STUDENT, UserRoles.ASSISTANT)
  @UseGuards(AuthGuard, Roleguard)
  async student(@Param('studentId', ParseIntPipe) studentId: number, @Payload() payload: payloadType.PayloadType) {
    return this.svc.reviewStudent(await this.svc.resolveTeacherId(payload), studentId);
  }

  @Delete(':assistantId')
  @Roles(UserRoles.INSTRACTOR)
  @UseGuards(AuthGuard, Roleguard)
  remove(@Param('assistantId', ParseIntPipe) assistantId: number, @Payload() payload: payloadType.PayloadType) {
    return this.svc.remove(payload.id, assistantId);
  }
}
