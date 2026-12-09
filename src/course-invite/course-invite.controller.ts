import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Roleguard } from 'src/common/Guards/role.guard';
import { Payload } from 'src/common/Decorators/payload.decorator';
import { Roles } from 'src/common/Decorators/role.decorator';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import * as paylodType from 'src/utils/types/paylod.type';
import { CourseInviteService } from './course-invite.service';
import { InviteStudentDto } from './course-invite.dto';

@Controller('api/course-invites')
export class CourseInviteController {
  constructor(private readonly invites: CourseInviteService) {}

  // The teacher adds a student's email to one of his courses, for free.
  @Post()
  @Roles(UserRoles.INSTRACTOR, UserRoles.ADMIN)
  @UseGuards(AuthGuard, Roleguard)
  invite(@Body() body: InviteStudentDto, @Payload() p: paylodType.PayloadType) {
    return this.invites.invite(p.id, p.role, body);
  }

  // The invites of one course still waiting for the person to sign up.
  @Get('course/:courseId')
  @Roles(UserRoles.INSTRACTOR, UserRoles.ADMIN)
  @UseGuards(AuthGuard, Roleguard)
  list(@Param('courseId', new ParseIntPipe) courseId: number, @Payload() p: paylodType.PayloadType) {
    return this.invites.listForCourse(p.id, p.role, courseId);
  }

  @Patch(':id/revoke')
  @Roles(UserRoles.INSTRACTOR, UserRoles.ADMIN)
  @UseGuards(AuthGuard, Roleguard)
  revoke(@Param('id', new ParseIntPipe) id: number, @Payload() p: paylodType.PayloadType) {
    return this.invites.revoke(p.id, p.role, id);
  }
}
