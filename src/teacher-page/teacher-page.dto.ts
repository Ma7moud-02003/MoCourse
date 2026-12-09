import { IsInt, IsOptional, IsString, MaxLength } from 'class-validator';

// What a teacher can change on his public page. An empty string clears bio, city, subject,
// the WhatsApp number or the intro video link; a null trialLessonId removes the free lesson.
export class UpdateTeacherPageDto {
  @IsOptional()
  @IsString()
  @MaxLength(600)
  bio?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  city?: string;

  // what he teaches, one short line, e.g. "رياضيات"
  @IsOptional()
  @IsString()
  @MaxLength(60)
  subject?: string;

  // the link name, checked in the service (letters, digits, dashes)
  @IsOptional()
  @IsString()
  @MaxLength(40)
  slug?: string;

  // the number a visitor taps: "كلمني على واتساب" (checked in the service)
  @IsOptional()
  @IsString()
  @MaxLength(20)
  whatsapp?: string;

  // a YouTube or Vimeo link (checked in the service)
  @IsOptional()
  @IsString()
  @MaxLength(300)
  introVideoUrl?: string;

  // the one lesson a visitor may watch before joining; null removes it (checked in the service)
  @IsOptional()
  @IsInt()
  trialLessonId?: number | null;
}
