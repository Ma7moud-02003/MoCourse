import { Body, Controller, Delete, Get, Param, ParseIntPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Roleguard } from 'src/common/Guards/role.guard';
import { Roles } from 'src/common/Decorators/role.decorator';
import { Payload } from 'src/common/Decorators/payload.decorator';
import * as paylodType from 'src/utils/types/paylod.type';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { QuestionBankService } from './question-bank.service';
import {
  AutoPickDto,
  CreateBankQuestionDto,
  InsertIntoExamDto,
  ListBankQuestionsDto,
  UpdateBankQuestionDto,
} from './dtos/bank-question.dto';

// بنك الأسئلة: the teacher's own questions, written once and used in any exam.
@Controller('api/question-bank')
export class QuestionBankController {
  constructor(private readonly bank: QuestionBankService) {}

  @Post('')
  @Roles(UserRoles.ADMIN, UserRoles.INSTRACTOR)
  @UseGuards(AuthGuard, Roleguard)
  create(@Body() body: CreateBankQuestionDto, @Payload() payload: paylodType.PayloadType) {
    return this.bank.create(payload.id, body);
  }

  @Get('')
  @Roles(UserRoles.ADMIN, UserRoles.INSTRACTOR)
  @UseGuards(AuthGuard, Roleguard)
  list(@Query() query: ListBankQuestionsDto, @Payload() payload: paylodType.PayloadType) {
    return this.bank.list(payload.id, query);
  }

  @Post('auto-pick')
  @Roles(UserRoles.ADMIN, UserRoles.INSTRACTOR)
  @UseGuards(AuthGuard, Roleguard)
  autoPick(@Body() body: AutoPickDto, @Payload() payload: paylodType.PayloadType) {
    return this.bank.autoPick(payload.id, body);
  }

  @Post('into-exam')
  @Roles(UserRoles.ADMIN, UserRoles.INSTRACTOR)
  @UseGuards(AuthGuard, Roleguard)
  intoExam(@Body() body: InsertIntoExamDto, @Payload() payload: paylodType.PayloadType) {
    return this.bank.insertIntoExam(payload.id, body);
  }

  @Patch(':id')
  @Roles(UserRoles.ADMIN, UserRoles.INSTRACTOR)
  @UseGuards(AuthGuard, Roleguard)
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: UpdateBankQuestionDto,
    @Payload() payload: paylodType.PayloadType,
  ) {
    return this.bank.update(payload.id, id, body);
  }

  @Delete(':id')
  @Roles(UserRoles.ADMIN, UserRoles.INSTRACTOR)
  @UseGuards(AuthGuard, Roleguard)
  remove(@Param('id', ParseIntPipe) id: number, @Payload() payload: paylodType.PayloadType) {
    return this.bank.remove(payload.id, id);
  }
}
