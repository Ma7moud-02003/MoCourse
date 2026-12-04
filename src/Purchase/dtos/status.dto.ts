import { IsEnum, IsOptional, IsString, MaxLength } from "class-validator";
import { StatusEnum } from "src/utils/enums/purchaseStatus.enum";

export class UpdatePurchaseStatusDto {
  @IsEnum(StatusEnum)
  status!: StatusEnum

  // why it was refused (used only with FAILED): the student sees it on his request
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}