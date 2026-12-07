import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class CommissionDecisionDto {
  /** paid = the transfer arrived; pending = undo a wrong confirmation */
  @IsIn(['paid', 'pending'])
  status!: 'paid' | 'pending';

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string;
}
