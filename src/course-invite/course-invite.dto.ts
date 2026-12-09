import { IsInt, IsOptional, IsString, Length, Min } from 'class-validator';
import { Type } from 'class-transformer';

/** What the teacher sends to add a student to a course by email, for free. */
export class InviteStudentDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  courseId!: number;

  @IsString()
  @Length(3, 190)
  email!: string;

  /** an optional line the student reads in the email (his name, for example) */
  @IsOptional()
  @IsString()
  @Length(0, 120)
  note?: string;
}
