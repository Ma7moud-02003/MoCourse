import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class DeleteAccountDto {
  // the password, OR a fresh Google token for accounts that signed up with Google (they have no password)
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  @IsOptional()
  password?: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(4000)
  @IsOptional()
  googleCredential?: string;
}
