import { IsOptional, IsString, MaxLength } from 'class-validator';

/**
 * The student's own contact numbers. Both are optional and an empty string clears one:
 * the phone is only for the teacher to reach him, and the guardian number is the parent's WhatsApp.
 */
export class UpdateContactDto {
  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  guardianWhatsapp?: string;
}
