import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Roleguard } from 'src/common/Guards/role.guard';
import { Roles } from 'src/common/Decorators/role.decorator';
import { Payload } from 'src/common/Decorators/payload.decorator';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import * as paylodType from 'src/utils/types/paylod.type';
import { CommissionService } from './commission.service';
import { CommissionDecisionDto } from './dtos/commission-decision.dto';
import { RunCommissionDto } from './dtos/run-commission.dto';

/** Admins only: what each teacher owes for a month, and confirming the transfers that came in. */
@Controller('api/admin/commission')
@Roles(UserRoles.ADMIN)
@UseGuards(AuthGuard, Roleguard)
export class CommissionAdminController {
  constructor(private readonly commission: CommissionService) {}

  // read only: looking at the list never writes an invoice and never tells a teacher anything
  @Get('')
  list(@Query('period') period?: string) {
    return this.commission.adminList(period);
  }

  // read only: what the month-end run would create, change or void, with nobody told
  @Get('preview')
  preview() {
    return this.commission.preview();
  }

  // the month-end run: recalculate every month that has ended and tell the teachers who owe something
  @Post('run')
  async run(@Body() body: RunCommissionDto) {
    await this.commission.sync();
    return this.commission.adminList(body?.period);
  }

  @Patch(':id')
  decide(
    @Param('id', new ParseIntPipe) id: number,
    @Body() body: CommissionDecisionDto,
    @Payload() payload: paylodType.PayloadType,
  ) {
    return this.commission.adminSetStatus(id, body.status, payload.id, body.note);
  }
}
