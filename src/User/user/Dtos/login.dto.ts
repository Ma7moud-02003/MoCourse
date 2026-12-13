import { IsOptional, IsString, MaxLength, MinLength } from "class-validator";

/** Students sign in with their phone; teachers and admins use their email. */
export class LoginDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  identifier?: string;

  // Kept as a compatibility alias for older frontend builds.
  @IsOptional()
  @IsString()
  @MaxLength(100)
  email?: string;

  @MinLength(6)
  @MaxLength(150)
  @IsString()
  password!: string;
}
