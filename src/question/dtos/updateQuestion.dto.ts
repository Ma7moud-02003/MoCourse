import { Type } from "class-transformer";
import { IsArray, IsEnum, IsInt, IsOptional, IsString, IsUrl, MaxLength, Min, ValidateNested } from "class-validator";
import { UpdateChoiseDto } from "src/choice/dtos/update.dto";
import { QuestionType } from "src/utils/enums/questionTyoe.enum";

export class UpdateQuestionDto {
  @IsString()
  @IsOptional()
  question!: string;

  @IsOptional()
  @IsEnum(QuestionType)
  type!: QuestionType;

  @IsOptional()
  @IsInt()
  @Min(1)
  mark!: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  order!: number;

  // a new picture: both fields together. null on both removes the current picture. Left out = unchanged.
  @IsOptional()
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(1000)
  imageUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  imagePublicId?: string | null;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateChoiseDto)
  choices!:UpdateChoiseDto[];
}
