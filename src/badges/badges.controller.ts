import { Controller, Get, Param, ParseIntPipe, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Roleguard } from 'src/common/Guards/role.guard';
import { Roles } from 'src/common/Decorators/role.decorator';
import { Payload } from 'src/common/Decorators/payload.decorator';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import * as paylodType from 'src/utils/types/paylod.type';
import { BadgesService } from './badges.service';

@Controller('api/badges')
export class BadgesController {
  constructor(private readonly badges: BadgesService) {}

  // the logged-in student's own badges
  @Get('me')
  @UseGuards(AuthGuard)
  mine(@Payload() payload: paylodType.PayloadType) {
    return this.badges.mine(payload.id);
  }

  // a teacher reads the earned badges of a student in one of his courses
  @Get('student/:studentId')
  @Roles(UserRoles.INSTRACTOR)
  @UseGuards(AuthGuard, Roleguard)
  forStudent(@Param('studentId', ParseIntPipe) studentId: number, @Payload() payload: paylodType.PayloadType) {
    return this.badges.forStudent(payload.id, studentId);
  }
}
