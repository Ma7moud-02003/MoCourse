import { Controller, Get, UseGuards } from '@nestjs/common';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { CommissionService } from './commission.service';

/**
 * One cheap question any logged-in user can ask: is the platform commission switched on?
 * The menu item in the app is shown or hidden from this answer, so nothing new appears while
 * the feature is off. It reads the flag only and touches no data.
 */
@Controller('api/commission')
export class CommissionStatusController {
  constructor(private readonly commission: CommissionService) {}

  @Get('status')
  @UseGuards(AuthGuard)
  status() {
    return { enabled: this.commission.enabled() };
  }
}
