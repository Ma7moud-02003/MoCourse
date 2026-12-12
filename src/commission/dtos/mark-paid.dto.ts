import { IsOptional, IsString, MaxLength } from 'class-validator';

export class MarkCommissionPaidDto {
  /** the transfer reference the teacher typed (wallet transaction number, bank note...) */
  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}
