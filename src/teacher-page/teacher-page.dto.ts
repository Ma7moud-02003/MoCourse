import { IsOptional, IsString, MaxLength } from 'class-validator';

// What a teacher can change on his public page. An empty string clears bio, city or subject.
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
}
