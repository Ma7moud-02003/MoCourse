import { ClassSerializerInterceptor, Module } from '@nestjs/common';
import { SentryModule, SentryGlobalFilter } from '@sentry/nestjs/setup';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { CommissionModule } from './commission/commission.module';
import { CommissionInvoiceEntity } from './commission/commission-invoice.entity';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserModule } from './User/user/user.module';
import { CategoryModule } from './category/category.module';
import { CourseModule } from './course/course.module';
import { SectionModule } from './section/section.module';
import { LessonModule } from './lesson/lesson.module';
import { EnrollmentModule } from './enrollment/enrollment.module';
import { ProgressModule } from './progress/progress.module';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TeacherAssistantEntity } from './teacher-assistant/teacher-assistant.entity';
import { TeacherAssistantModule } from './teacher-assistant/teacher-assistant.module';
import { TeacherPageModule } from './teacher-page/teacher-page.module';
import { UserEntity } from './User/user.entity';
import { CourseEntity } from './course/course.entity';
import { CategoryEntity } from './category/category.entity';
import { SectionEntity } from './section/section.entity';
import { LessonsEntity } from './lesson/lessons.entity';
import { EnrollmentEntity } from './enrollment/enrollment.entity';
import { SectionAccessEntity } from './enrollment/section-access.entity';
import { ProgressEntity } from './progress/progress.entity';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { PurchaseMoule } from './Purchase/purchase.module';
import { PurchaseEntity } from './Purchase/purchase.entity';
import { PaymentinfoModule } from './instructor-payment-info/paymentinfo/paymentinfo.module';
import { PaymentInfoEntity } from './instructor-payment-info/paymentInfo.entity';
import { QuestionModule } from './question/question.module';
import { QuizAttemptModule } from './quiz-attempt/quiz-attempt.module';
import { QuestionEntity } from './question/question.entity';
import { QuizAttemptEntity } from './quiz-attempt/quiz-attemp.entity';
import { StudentAnswerEntity } from './student-answer/student_answer.entity';
import { ChoiceEntity } from './choice/choise.entity';
import { QuizEntity } from './quiz/quiz.entity';
import { QuizModule } from './quiz/quiz.module';
import { ReviewModule } from './review/review.module';
import { ReviewEntity } from './review/review.enity';
import { DashboaredModule } from './dashboared/dashboared.module';
import { CertificateModule } from './certificate/certificate.module';
import { CertificateEntity } from './certificate/certificate.entity';
import { UploadModule } from './common/upload/upload.module';
import { NotificationsModule } from './notifications/notifications.module';
import { NotificationEntity } from './notifications/notification.entity';
import { AdminModule } from './admin/admin.module';
import { AdminLogEntity } from './admin/admin-log.entity';
import { FeedbackModule } from './feedback/feedback.module';
import { MessagesModule } from './messages/messages.module';
import { AnnouncementsModule } from './announcements/announcements.module';
import { ConversationEntity } from './messages/conversation.entity';
import { MessageEntity } from './messages/message.entity';
import { AnnouncementEntity } from './announcements/announcement.entity';
import { ExamAiModule } from './exam-ai/exam-ai.module';
import { FeedbackEntity } from './feedback/feedback.entity';
import { SubscriptionCodeModule } from './subscription-code/subscription-code.module';
import { SubscriptionCodeEntity } from './subscription-code/subscription-code.entity';
import { SubscriptionCodeAttemptEntity } from './subscription-code/code-attempt.entity';
import { CourseInviteModule } from './course-invite/course-invite.module';
import { CourseInviteEntity } from './course-invite/course-invite.entity';
import { ReportsModule } from './reports/reports.module';
import { QuestionBankModule } from './question-bank/question-bank.module';
import { HomeworkModule } from './homework/homework.module';
import { HomeworkEntity } from './homework/homework.entity';
import { HomeworkSubmissionEntity } from './homework/homework-submission.entity';
import { BankQuestionEntity } from './question-bank/bank-question.entity';
import { BankChoiceEntity } from './question-bank/bank-choice.entity';
import { BadgesModule } from './badges/badges.module';
import { StudentBadgeEntity } from './badges/student-badge.entity';
import { LessonNotesModule } from './lesson-notes/lesson-notes.module';
import { LessonNoteEntity } from './lesson-notes/lesson-note.entity';
import { LessonQuestionEntity } from './lesson-community/lesson-question.entity';
import { PushModule } from './push/push.module';
import { PushSubscriptionEntity } from './push/push-subscription.entity';
import { LessonCommunityModule } from './lesson-community/lesson-community.module';
import { BooksModule } from './books/books.module';
import { BookEntity } from './books/book.entity';
import { BookPurchaseEntity } from './books/book-purchase.entity';



@Module({
  imports: [
  SentryModule.forRoot(),
  ConfigModule.forRoot({
    isGlobal:true,
    envFilePath:`.env.${process.env.NODE_ENV}`
  }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        return {
          username: config.get<string>('DB_USERNAME'),
          password: config.get<string>('DB_PASSWORD'),
          database: config.get<string>('DB_DATABASE'),
          port: config.get<number>('DB_PORT'),
          type: 'postgres',
          host: config.get<string>('DB_HOST') || 'localhost',
          synchronize: process.env.NODE_ENV !=='production',
          // Neon requires SSL; DB_SSL=true enables it in production
          ssl: config.get<string>('DB_SSL') === 'true' ? { rejectUnauthorized: false } : false,
          // small pool + short timeouts so serverless instances don't exhaust Neon connections
          extra: {
            max: Number(config.get('DB_POOL_MAX') ?? 5),
            idleTimeoutMillis: 10000,
            connectionTimeoutMillis: 10000,
          },
          entities: [UserEntity,CourseEntity,CategoryEntity,SectionEntity,LessonsEntity,
            EnrollmentEntity,SectionAccessEntity,ProgressEntity,PurchaseEntity,PaymentInfoEntity,CertificateEntity,
             // quize enties
          QuestionEntity,QuizEntity,QuizAttemptEntity,StudentAnswerEntity,ChoiceEntity,ReviewEntity,NotificationEntity,TeacherAssistantEntity,AdminLogEntity,FeedbackEntity,CommissionInvoiceEntity,
          ConversationEntity,MessageEntity,AnnouncementEntity,
          SubscriptionCodeEntity,SubscriptionCodeAttemptEntity,CourseInviteEntity,
          BankQuestionEntity,BankChoiceEntity,
          HomeworkEntity,HomeworkSubmissionEntity,StudentBadgeEntity,LessonNoteEntity,LessonQuestionEntity,
          PushSubscriptionEntity, BookEntity, BookPurchaseEntity
          ]
        }
      }
    }),
     
    UserModule, CategoryModule, CourseModule, SectionModule, LessonModule,
     EnrollmentModule, ProgressModule,PurchaseMoule,TeacherAssistantModule,
     PaymentinfoModule,DashboaredModule,
      QuizModule,
       QuestionModule, 
      QuizAttemptModule, 
      ReviewModule, CertificateModule, NotificationsModule, UploadModule, AdminModule, FeedbackModule, TeacherPageModule, ExamAiModule, CommissionModule,
     MessagesModule, AnnouncementsModule,
     SubscriptionCodeModule, CourseInviteModule, QuestionBankModule, ReportsModule, HomeworkModule, BadgesModule, LessonNotesModule, BooksModule, LessonCommunityModule,
     PushModule,
     
    ],
  controllers: [AppController],
  providers: [AppService,
    {
      provide: APP_FILTER,
      useClass: SentryGlobalFilter,
    },
    {
      provide:APP_INTERCEPTOR,
      useClass:ClassSerializerInterceptor
    }
  ],
})
export class AppModule { }
