import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { Roleguard } from 'src/common/Guards/role.guard';
import { Roles } from 'src/common/Decorators/role.decorator';
import { Payload } from 'src/common/Decorators/payload.decorator';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import * as paylodType from 'src/utils/types/paylod.type';
import { ReportsService } from './reports.service';

/** The teacher's reports: his own courses only, whoever asks. */
@Controller('api/reports')
@Roles(UserRoles.INSTRACTOR)
@UseGuards(AuthGuard, Roleguard)
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  // ?period=month|quarter|year|all (anything else reads as month)
  @Get('teacher')
  teacher(@Payload() payload: paylodType.PayloadType, @Query('period') period?: string) {
    return this.reports.teacherReport(payload.id, period);
  }
}
