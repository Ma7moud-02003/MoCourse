import { Module } from '@nestjs/common';
import { CommonModule } from 'src/common/common.module';
import { BadgesController } from './badges.controller';
import { BadgesService } from './badges.service';

@Module({
  // the guards are built from CommonModule's JwtService
  imports: [CommonModule],
  controllers: [BadgesController],
  providers: [BadgesService],
})
export class BadgesModule {}
