import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/** One photo of a solution, as Cloudinary returned it after the browser uploaded it. */
export class HomeworkPhotoDto {
  @IsUrl({ protocols: ['https'], require_protocol: true })
  @MaxLength(1000)
  url!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  publicId!: string;
}

/** What the teacher sends when he hangs a homework on a lesson. */
export class CreateHomeworkDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  lessonId!: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  title!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  instructions!: string;

  // آخر ميعاد للتسليم (ISO date); empty = no deadline
  @IsOptional()
  @IsISO8601()
  dueAt?: string | null;

  // الدرجة من كام; empty = no marks, the teacher corrects with words
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  maxMark?: number | null;
}

/** Changing a homework. Only what is sent changes; `null` clears the deadline or the marks. */
export class UpdateHomeworkDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  title?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  instructions?: string;

  @IsOptional()
  @IsISO8601()
  dueAt?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  maxMark?: number | null;
}

/** What a student sends when he hands in: the photos of his solution, and a word if he wants. */
export class SubmitHomeworkDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => HomeworkPhotoDto)
  images!: HomeworkPhotoDto[];

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string | null;
}

/** The teacher's correction for one student's solution. */
export class ReviewSubmissionDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  studentId!: number;

  // تصحيحك: at least one of the two (a mark, or the words) is required
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  feedback?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  mark?: number | null;
}
