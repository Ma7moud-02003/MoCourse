import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BookEntity } from './book.entity';
import { BookPurchaseEntity } from './book-purchase.entity';
import { BooksController, BookPurchasesController } from './books.controller';
import { BooksService } from './books.service';
import { BookPurchaseService } from './book-purchase.service';
import { CommonModule } from 'src/common/common.module';
import { CloudinaryModule } from 'src/common/cloudinary/cloudinary.module';
import { CourseEntity } from 'src/course/course.entity';
import { EnrollmentModule } from 'src/enrollment/enrollment.module';
import { NotificationsModule } from 'src/notifications/notifications.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([BookEntity, BookPurchaseEntity, CourseEntity]),
    CommonModule,
    CloudinaryModule,
    // the audience of a book is the roster of its course
    EnrollmentModule,
    NotificationsModule,
  ],
  controllers: [BooksController, BookPurchasesController],
  providers: [BooksService, BookPurchaseService],
  // the admin accepts or refuses a book sale through the same decision the teacher uses
  exports: [BookPurchaseService],
})
export class BooksModule {}
