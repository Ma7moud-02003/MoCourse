import { IsString, MaxLength, MinLength } from 'class-validator';

export class CancelSubscriptionDto {
  // why the subscription is taken back: the student reads it on his request, and it is required
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  reason!: string;
}
