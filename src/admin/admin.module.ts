import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CommonModule } from 'src/common/common.module';
import { UserEntity } from 'src/User/user.entity';
import { CourseEntity } from 'src/course/course.entity';
import { PurchaseEntity } from 'src/Purchase/purchase.entity';
import { CategoryEntity } from 'src/category/category.entity';
import { ReviewEntity } from 'src/review/review.enity';
import { TeacherAssistantEntity } from 'src/teacher-assistant/teacher-assistant.entity';
import { AdminLogEntity } from './admin-log.entity';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { PurchaseMoule } from 'src/Purchase/purchase.module';
import { CourseModule } from 'src/course/course.module';
import { UserModule } from 'src/User/user/user.module';
import { BooksModule } from 'src/books/books.module';

@Module({
  controllers: [AdminController],
  providers: [AdminService],
  imports: [
    TypeOrmModule.forFeature([UserEntity, CourseEntity, PurchaseEntity, CategoryEntity, ReviewEntity, TeacherAssistantEntity, AdminLogEntity]),
    CommonModule, PurchaseMoule, CourseModule, UserModule,
    // book sales are decided through the book-purchase service the teacher's own page uses
    BooksModule,
  ],
})
export class AdminModule {}
