import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Roleguard } from 'src/common/Guards/role.guard';
import { Roles } from 'src/common/Decorators/role.decorator';
import { Payload } from 'src/common/Decorators/payload.decorator';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import * as paylodType from 'src/utils/types/paylod.type';
import { FeedbackService } from './feedback.service';
import { FeedbackStatusDto, ReplyFeedbackDto, SendFeedbackDto } from './feedback.dto';

// Teachers and students (assistants are refused): send a message, read your own and the replies.
@Controller('api/feedback')
@Roles(UserRoles.INSTRACTOR, UserRoles.STUDENT)
@UseGuards(AuthGuard, Roleguard)
export class FeedbackController {
  constructor(private feedback: FeedbackService) {}

  @Post()
  send(@Body() body: SendFeedbackDto, @Payload() p: paylodType.PayloadType) {
    // the row keeps who sent it, so the admin sees "مدرس" or "طالب" beside each message
    return this.feedback.send(p.id, p.role === UserRoles.STUDENT ? 'student' : 'teacher', body);
  }

  @Get('mine')
  mine(@Query() q: Record<string, string>, @Payload() p: paylodType.PayloadType) {
    return this.feedback.mine(p.id, q);
  }
}

// Admin inbox. There is no delete route on purpose.
@Controller('api/admin/feedback')
@Roles(UserRoles.ADMIN)
@UseGuards(AuthGuard, Roleguard)
export class FeedbackAdminController {
  constructor(private feedback: FeedbackService) {}

  @Get('new-count')
  newCount() {
    return this.feedback.newCount();
  }

  @Get()
  list(@Query() q: Record<string, string>) {
    return this.feedback.adminList(q);
  }

  @Patch(':id/status')
  setStatus(@Param('id', ParseIntPipe) id: number, @Body() body: FeedbackStatusDto, @Payload() p: paylodType.PayloadType) {
    return this.feedback.setStatus(id, body.status, p.id);
  }

  @Patch(':id/reply')
  reply(@Param('id', ParseIntPipe) id: number, @Body() body: ReplyFeedbackDto, @Payload() p: paylodType.PayloadType) {
    return this.feedback.reply(id, body.reply, p.id);
  }
}
