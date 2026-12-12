import { Module } from '@nestjs/common';
import { CommonModule } from 'src/common/common.module';
import { ReportsService } from './reports.service';
import { ReportsController } from './reports.controller';

@Module({
  // the guards on the controller are built from CommonModule's JwtService
  imports: [CommonModule],
  controllers: [ReportsController],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
