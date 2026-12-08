import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Roleguard } from 'src/common/Guards/role.guard';
import { Roles } from 'src/common/Decorators/role.decorator';
import { Payload } from 'src/common/Decorators/payload.decorator';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import * as paylodType from 'src/utils/types/paylod.type';
import { AnnouncementsService } from './announcements.service';
import { SendAnnouncementDto } from './announcements.dto';

// The admin writes to the teachers (one or all). The teachers read it in their notifications.
@Controller('api/admin/announcements')
@Roles(UserRoles.ADMIN)
@UseGuards(AuthGuard, Roleguard)
export class AnnouncementsController {
  constructor(private announcements: AnnouncementsService) {}

  @Post()
  send(@Body() body: SendAnnouncementDto, @Payload() p: paylodType.PayloadType) {
    return this.announcements.send(p.id, body);
  }

  @Get()
  list() {
    return this.announcements.list();
  }
}
