import { IsEnum, IsIn, IsInt, IsNotEmpty, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

// How hard the teacher asked the exam to be. The model is told this in words.
export enum ExamDifficulty {
  EASY = 'easy',
  MEDIUM = 'medium',
  HARD = 'hard',
}

// What the teacher sends: what he wants, how many questions, how hard.
// The questions are never saved by this endpoint: he reviews and edits them first.
export class GenerateExamDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(5)
  @MaxLength(1500)
  instructions!: string;

  @IsInt()
  @Min(1)
  @Max(30)
  count!: number;

  @IsEnum(ExamDifficulty)
  difficulty!: ExamDifficulty;

  // v1 writes multiple choice only. The field is accepted so the client can say what it wants,
  // and anything else is refused instead of quietly producing the wrong kind of question.
  @IsOptional()
  @IsIn(['MCQ', 'mcq'])
  type?: 'MCQ' | 'mcq';
}
