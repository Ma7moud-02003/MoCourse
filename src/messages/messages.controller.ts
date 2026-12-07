import { Body, Controller, Get, Param, ParseIntPipe, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Roleguard } from 'src/common/Guards/role.guard';
import { Roles } from 'src/common/Decorators/role.decorator';
import { Payload } from 'src/common/Decorators/payload.decorator';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import * as paylodType from 'src/utils/types/paylod.type';
import { MessagesService } from './messages.service';
import { StartConversationDto } from './dtos/start-conversation.dto';
import { SendMessageDto } from './dtos/send-message.dto';

// A student and his teacher, talking inside the platform. Assistants and admins are not part of it.
@Controller('api/messages')
@Roles(UserRoles.STUDENT, UserRoles.INSTRACTOR)
@UseGuards(AuthGuard, Roleguard)
export class MessagesController {
  constructor(private messages: MessagesService) {}

  // how many messages he has not opened (the number beside "الرسائل" in the menu)
  @Get('unread-count')
  unread(@Payload() p: paylodType.PayloadType) {
    return this.messages.unreadCount(p.id);
  }

  // the teachers a student may write to
  @Get('my-teachers')
  @Roles(UserRoles.STUDENT)
  myTeachers(@Payload() p: paylodType.PayloadType) {
    return this.messages.myTeachers(p.id);
  }

  // a student opens the conversation with one of his teachers
  @Post('start')
  @Roles(UserRoles.STUDENT)
  start(@Body() body: StartConversationDto, @Payload() p: paylodType.PayloadType) {
    return this.messages.start(p.id, body.teacherId);
  }

  // every conversation of the caller (a student sees his teachers, a teacher his students)
  @Get('conversations')
  list(@Payload() p: paylodType.PayloadType) {
    return this.messages.list(p.id, p.role);
  }

  // one conversation, oldest message first; opening it marks the other side's messages read
  @Get(':id')
  thread(
    @Param('id', ParseIntPipe) id: number,
    @Payload() p: paylodType.PayloadType,
    @Query('page') page?: string,
  ) {
    return this.messages.thread(id, p.id, Number(page) || 1);
  }

  @Post(':id')
  send(@Param('id', ParseIntPipe) id: number, @Body() body: SendMessageDto, @Payload() p: paylodType.PayloadType) {
    return this.messages.send(id, p.id, body.body);
  }
}
