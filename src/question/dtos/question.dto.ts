import { Type } from "class-transformer";
import { IsArray, IsEnum, IsInt, IsNotEmpty, IsOptional, IsString, IsUrl, MaxLength, Min, ValidateNested } from "class-validator";
import { CreateChoiceDto } from "src/choice/dtos/creat.dto";
import { QuestionType } from "src/utils/enums/questionTyoe.enum";
import { QuestionDifficulty } from "src/utils/enums/difficulty.enum";

export class CreateQuestionDto {
  @IsString()
  @IsNotEmpty()
  question!: string;

  @IsEnum(QuestionType)
  type!: QuestionType;

  @IsInt()
  @Min(1)
  mark!: number;

  // how hard it is; the question also goes into the teacher's bank, and this is what the bank files
  // it under. Empty means متوسط.
  @IsOptional()
  @IsEnum(QuestionDifficulty)
  difficulty?: QuestionDifficulty;

  @IsInt()
  @Min(1)
  order!: number;

  // optional picture: both fields together, from a direct upload of kind "question"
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

export class CreateQuestionsDto {
  @IsInt()
  @Min(1)
  quizId!: number;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateQuestionDto)
  questions!: CreateQuestionDto[];
}