import { Body, Controller, Get, Param, ParseIntPipe, Post, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Roleguard } from 'src/common/Guards/role.guard';
import { Roles } from 'src/common/Decorators/role.decorator';
import { Payload } from 'src/common/Decorators/payload.decorator';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import * as paylodType from 'src/utils/types/paylod.type';
import { CommissionService } from './commission.service';
import { MarkCommissionPaidDto } from './dtos/mark-paid.dto';

/** The teacher's own page: what he owes for which month, how to pay, when it is due. */
@Controller('api/teacher/commission')
@Roles(UserRoles.INSTRACTOR)
@UseGuards(AuthGuard, Roleguard)
export class CommissionController {
  constructor(private readonly commission: CommissionService) {}

  @Get('')
  overview(@Payload() payload: paylodType.PayloadType) {
    return this.commission.teacherOverview(payload.id);
  }

  // the teacher says he transferred the money; the admin still confirms it
  @Post(':id/paid')
  markPaid(
    @Param('id', new ParseIntPipe) id: number,
    @Body() body: MarkCommissionPaidDto,
    @Payload() payload: paylodType.PayloadType,
  ) {
    return this.commission.markSubmitted(payload.id, id, body.note);
  }
}
