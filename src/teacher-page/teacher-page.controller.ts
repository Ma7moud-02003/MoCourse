import { Body, Controller, Get, Param, Patch, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Roleguard } from 'src/common/Guards/role.guard';
import { Roles } from 'src/common/Decorators/role.decorator';
import { Payload } from 'src/common/Decorators/payload.decorator';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import * as paylodType from 'src/utils/types/paylod.type';
import { TeacherPageService } from './teacher-page.service';
import { UpdateTeacherPageDto } from './teacher-page.dto';

@Controller('api/teacher-page')
export class TeacherPageController {
  constructor(private page: TeacherPageService) {}

  // The teacher's own page settings. Declared before ":slug" so "me" is never read as a link name.
  @Get('me')
  @Roles(UserRoles.INSTRACTOR)
  @UseGuards(AuthGuard, Roleguard)
  mine(@Payload() p: paylodType.PayloadType) {
    return this.page.mine(p.id);
  }

  // Every lesson of his own courses, so the settings page can offer the free lesson as a list.
  @Get('me/lessons')
  @Roles(UserRoles.INSTRACTOR)
  @UseGuards(AuthGuard, Roleguard)
  lessons(@Payload() p: paylodType.PayloadType) {
    return this.page.myLessons(p.id);
  }

  @Patch('me')
  @Roles(UserRoles.INSTRACTOR)
  @UseGuards(AuthGuard, Roleguard)
  update(@Body() body: UpdateTeacherPageDto, @Payload() p: paylodType.PayloadType) {
    return this.page.update(p.id, body);
  }

  // Public: the list of teachers shown on the home page.
  @Get()
  list() {
    return this.page.list();
  }

  // Public: anyone with the link, no login.
  @Get(':slug')
  show(@Param('slug') slug: string) {
    return this.page.show(slug);
  }
}
