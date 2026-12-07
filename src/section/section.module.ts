import { forwardRef, Module } from '@nestjs/common';
import { SectionController } from './section.controller';
import { SectionService } from './section.service';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SectionEntity } from './section.entity';
import { CommonModule } from 'src/common/common.module';
import { CourseModule } from 'src/course/course.module';
import { EnrollmentModule } from 'src/enrollment/enrollment.module';
import { CommissionModule } from 'src/commission/commission.module';

@Module({
  controllers: [SectionController],
  providers: [SectionService],
    imports:[TypeOrmModule.forFeature([SectionEntity]),CommonModule,  forwardRef(() => CourseModule),forwardRef(()=>EnrollmentModule),CommissionModule],
    exports:[SectionService]
  
})
export class SectionModule {}
