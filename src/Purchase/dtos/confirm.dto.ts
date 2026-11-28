import { IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength } from "class-validator";
import { PaymentMethoeEnum } from "src/utils/enums/paymentMethode.enum";

export class ConfirmCheckoutDto{
    @IsEnum(PaymentMethoeEnum)
    paymentMethod!:PaymentMethoeEnum;
    @IsString()
    @IsNotEmpty()
    @MaxLength(100)
    transactionId!:string;

    // direct upload: public_id of a payment screenshot the browser sent straight to Cloudinary (used when no file is sent)
    @IsOptional()
    @IsString()
    @MaxLength(300)
    proofPublicId?:string;
}
