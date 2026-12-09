import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { BankQuestionEntity } from './bank-question.entity';
import { BankChoiceEntity } from './bank-choice.entity';
import { QuestionBankController } from './question-bank.controller';
import { QuestionBankService } from './question-bank.service';
import { CourseEntity } from 'src/course/course.entity';
import { SectionEntity } from 'src/section/section.entity';
import { LessonsEntity } from 'src/lesson/lessons.entity';
import { QuizModule } from 'src/quiz/quiz.module';
import { CommonModule } from 'src/common/common.module';
import { CloudinaryModule } from 'src/common/cloudinary/cloudinary.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([BankQuestionEntity, BankChoiceEntity, CourseEntity, SectionEntity, LessonsEntity]),
    QuizModule,
    CommonModule,
    CloudinaryModule,
  ],
  controllers: [QuestionBankController],
  providers: [QuestionBankService],
})
export class QuestionBankModule {}
