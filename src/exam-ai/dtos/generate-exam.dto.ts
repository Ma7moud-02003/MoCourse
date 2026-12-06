import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

// How hard the teacher asked the exam to be. The model is told this in words.
export enum ExamDifficulty {
  EASY = 'easy',
  MEDIUM = 'medium',
  HARD = 'hard',
}

// What kind of questions he wants. "mixed" lets the model choose per question.
export const EXAM_QUESTION_TYPES = ['mcq', 'true_false', 'mixed'] as const;
export type ExamQuestionType = (typeof EXAM_QUESTION_TYPES)[number];

// What the teacher sends. Everything arrives as text because the request can be multipart
// (a PDF upload), so count is turned into a number here.
// The questions are never saved by this endpoint: he reviews and edits them first.
export class GenerateExamDto {
  // The lesson text, pasted instead of uploaded.
  @IsOptional()
  @IsString()
  @MaxLength(20000)
  sourceText?: string;

  // Used only when there is no file and no pasted text.
  @IsOptional()
  @IsString()
  @MaxLength(300)
  topic?: string;

  // Which pages of the PDF to use, like "2-7" or "1,3-5". Empty means the whole file.
  @IsOptional()
  @IsString()
  @MaxLength(60)
  pages?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  grade?: string;

  // Anything the teacher wants the model to keep in mind.
  @IsOptional()
  @IsString()
  @MaxLength(600)
  note?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(30)
  count!: number;

  @IsIn(EXAM_QUESTION_TYPES)
  type!: ExamQuestionType;

  @IsEnum(ExamDifficulty)
  difficulty!: ExamDifficulty;
}
