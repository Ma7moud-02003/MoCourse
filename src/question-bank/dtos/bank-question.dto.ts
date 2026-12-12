import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { CreateChoiceDto } from 'src/choice/dtos/creat.dto';
import { QuestionType } from 'src/utils/enums/questionTyoe.enum';
import { QuestionDifficulty } from 'src/utils/enums/difficulty.enum';
import { CourseLevel } from 'src/utils/enums/level.enum';

/** What the teacher sends when he writes a question in the bank. */
export class CreateBankQuestionDto {
  @IsString()
  @IsNotEmpty()
  question!: string;

  @IsEnum(QuestionType)
  type!: QuestionType;

  @IsEnum(QuestionDifficulty)
  difficulty!: QuestionDifficulty;

  @IsInt()
  @Min(1)
  mark!: number;

  // the grade the question is for; empty when it comes with a lesson (the lesson's course has it)
  @IsOptional()
  @IsEnum(CourseLevel)
  grade?: CourseLevel;

  // the lesson it belongs to, and (optionally) the course or section when there is no lesson
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  lessonId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  courseId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  sectionId?: number;

  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(1000)
  imageUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  imagePublicId?: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateChoiceDto)
  choices!: CreateChoiceDto[];
}

/** Changing a bank question. Only what is sent changes; choices replace the old ones as a set. */
export class UpdateBankQuestionDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  question?: string;

  @IsOptional()
  @IsEnum(QuestionType)
  type?: QuestionType;

  @IsOptional()
  @IsEnum(QuestionDifficulty)
  difficulty?: QuestionDifficulty;

  @IsOptional()
  @IsInt()
  @Min(1)
  mark?: number;

  @IsOptional()
  @IsEnum(CourseLevel)
  grade?: CourseLevel;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  lessonId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  courseId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  sectionId?: number;

  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(1000)
  imageUrl?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  imagePublicId?: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateChoiceDto)
  choices?: CreateChoiceDto[];
}

/** What the bank list can be narrowed by. */
export class ListBankQuestionsDto {
  @IsOptional()
  @IsEnum(CourseLevel)
  grade?: CourseLevel;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  lessonId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  courseId?: number;

  @IsOptional()
  @IsEnum(QuestionDifficulty)
  difficulty?: QuestionDifficulty;

  @IsOptional()
  @IsEnum(QuestionType)
  type?: QuestionType;

  // a word or a part of a word in the question text
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

/**
 * The one-click pick: how many of each difficulty to take.
 * A teacher asks for 20 as "5 easy, 10 medium, 5 hard".
 */
export class AutoPickDto {
  @IsOptional()
  @IsEnum(CourseLevel)
  grade?: CourseLevel;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  lessonId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  courseId?: number;

  @IsOptional()
  @IsEnum(QuestionType)
  type?: QuestionType;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  easy?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  medium?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  hard?: number;
}

/** Put chosen bank questions into an exam. Each one is copied; the bank is never linked to it. */
export class InsertIntoExamDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  quizId!: number;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(1, { each: true })
  questionIds!: number[];
}
