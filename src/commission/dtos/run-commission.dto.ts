import { IsOptional, Matches } from 'class-validator';

export class RunCommissionDto {
  /** the month to look at, 'YYYY-MM'; empty means every month */
  @IsOptional()
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'period must look like 2026-11' })
  period?: string;
}
