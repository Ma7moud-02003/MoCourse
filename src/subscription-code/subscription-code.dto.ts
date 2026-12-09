import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';

/** What the teacher sends to make codes for one course. */
export class GenerateCodesDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  courseId!: number;

  /** how many codes at once (1 to 50); empty means one */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  count?: number;

  /** empty = the code opens the whole course; set = it opens only this section */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  sectionId?: number;

  /** last day the codes work, YYYY-MM-DD (the whole day counts); empty = no date */
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'التاريخ لازم يكون بالشكل YYYY-MM-DD' })
  expiresOn?: string;

  /** when set, only this email may use the code */
  @IsOptional()
  @IsString()
  @Length(3, 190)
  email?: string;
}

/** What a student sends when he has a code. */
export class RedeemCodeDto {
  @IsString()
  @Length(1, 32)
  code!: string;
}
