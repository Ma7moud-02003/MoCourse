import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Roleguard } from 'src/common/Guards/role.guard';
import { Payload } from 'src/common/Decorators/payload.decorator';
import { Roles } from 'src/common/Decorators/role.decorator';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import * as paylodType from 'src/utils/types/paylod.type';
import { SubscriptionCodeService } from './subscription-code.service';
import { GenerateCodesDto, RedeemCodeDto } from './subscription-code.dto';

@Controller('api/subscription-codes')
export class SubscriptionCodeController {
  constructor(private readonly codes: SubscriptionCodeService) {}

  // The teacher makes codes for one of his courses.
  @Post()
  @Roles(UserRoles.INSTRACTOR, UserRoles.ADMIN)
  @UseGuards(AuthGuard, Roleguard)
  generate(@Body() body: GenerateCodesDto, @Payload() p: paylodType.PayloadType) {
    return this.codes.generate(p.id, p.role, body);
  }

  // A student uses a code: he joins the course and the price is recorded as an earning.
  @Post('redeem')
  @Roles(UserRoles.STUDENT)
  @UseGuards(AuthGuard, Roleguard)
  redeem(@Body() body: RedeemCodeDto, @Payload() p: paylodType.PayloadType) {
    return this.codes.redeem(p.id, body.code);
  }

  // Every code of one course, with who used it and when.
  @Get('course/:courseId')
  @Roles(UserRoles.INSTRACTOR, UserRoles.ADMIN)
  @UseGuards(AuthGuard, Roleguard)
  list(@Param('courseId', new ParseIntPipe) courseId: number, @Payload() p: paylodType.PayloadType) {
    return this.codes.listForCourse(p.id, p.role, courseId);
  }

  @Patch(':id/revoke')
  @Roles(UserRoles.INSTRACTOR, UserRoles.ADMIN)
  @UseGuards(AuthGuard, Roleguard)
  revoke(@Param('id', new ParseIntPipe) id: number, @Payload() p: paylodType.PayloadType) {
    return this.codes.revoke(p.id, p.role, id);
  }
}
