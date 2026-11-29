import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommonModule } from 'src/common/common.module';
import { UserEntity } from 'src/User/user.entity';
import { PurchaseEntity } from 'src/Purchase/purchase.entity';
import { EnrollmentEntity } from 'src/enrollment/enrollment.entity';
import { TeacherAssistantEntity } from './teacher-assistant.entity';
import { TeacherAssistantService } from './teacher-assistant.service';
import { TeacherAssistantController } from './teacher-assistant.controller';

@Module({
  controllers: [TeacherAssistantController],
  providers: [TeacherAssistantService],
  imports: [TypeOrmModule.forFeature([TeacherAssistantEntity, UserEntity, PurchaseEntity, EnrollmentEntity]), CommonModule],
  exports: [TeacherAssistantService],
})
export class TeacherAssistantModule {}
