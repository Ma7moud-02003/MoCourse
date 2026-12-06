import { IsOptional, IsString, Length, Matches, ValidateIf } from 'class-validator';

// The form on the teacher's page sends every field, and the ones he left empty arrive as "".
// An empty string must mean "he did not use this one", not "an invalid value": otherwise a teacher
// who fills only InstaPay cannot save at all (every empty field failed its rule below).
const filled = (value?: string) => typeof value === 'string' && value.trim() !== '';

export class PaymentInfoDto {
  @ValidateIf((o: PaymentInfoDto) => filled(o.instapay))
  @IsString()
  @Length(5, 100)
  instapay?: string;

  @ValidateIf((o: PaymentInfoDto) => filled(o.vodafoneCash))
  @Matches(/^01[0125][0-9]{8}$/, {
    message: 'Invalid Vodafone Cash number',
  })
  vodafoneCash?: string;

  @ValidateIf((o: PaymentInfoDto) => filled(o.orangeCash))
  @Matches(/^01[0125][0-9]{8}$/, {
    message: 'Invalid Orange Cash number',
  })
  orangeCash?: string;

  @ValidateIf((o: PaymentInfoDto) => filled(o.bankAccount))
  @IsString()
  @Length(10, 34)
  bankAccount?: string;

  // optional: a teacher may add only the one number he uses, and fill the name later
  @ValidateIf((o: PaymentInfoDto) => filled(o.ownerName))
  @IsString()
  @Length(3, 100)
  ownerName?: string;
}
