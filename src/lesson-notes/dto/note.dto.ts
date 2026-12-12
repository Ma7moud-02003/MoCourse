import { IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export const NOTE_MAX = 2000;

export class CreateNoteDto {
  @IsString()
  @MinLength(1)
  @MaxLength(NOTE_MAX)
  body!: string;

  // the second of the video he was at (optional)
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(86400)
  second?: number;
}

export class UpdateNoteDto {
  @IsString()
  @MinLength(1)
  @MaxLength(NOTE_MAX)
  body!: string;
}
