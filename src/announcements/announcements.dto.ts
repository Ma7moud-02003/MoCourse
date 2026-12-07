import { IsInt, IsOptional, IsString, Length, Min } from 'class-validator';

export class SendAnnouncementDto {
  @IsString()
  @Length(3, 150)
  title!: string;

  @IsString()
  @Length(3, 1000)
  body!: string;

  // empty = every teacher
  @IsOptional()
  @IsInt()
  @Min(1)
  teacherId?: number;
}
