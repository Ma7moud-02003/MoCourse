import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommonModule } from 'src/common/common.module';
import { UserEntity } from 'src/User/user.entity';
import { TeacherPageController } from './teacher-page.controller';
import { TeacherPageService } from './teacher-page.service';

@Module({
  imports: [TypeOrmModule.forFeature([UserEntity]), CommonModule],
  controllers: [TeacherPageController],
  providers: [TeacherPageService],
})
export class TeacherPageModule {}
