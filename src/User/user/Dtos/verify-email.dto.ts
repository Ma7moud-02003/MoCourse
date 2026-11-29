import { IsEmail, IsNotEmpty, IsString, Matches, MaxLength } from "class-validator";

export class VerifyEmailDto{
@MaxLength(100)
@IsEmail()
@IsString()
@IsNotEmpty()
email:string|undefined;

@Matches(/^\d{6}$/)
code:string|undefined;
}

export class ResendCodeDto{
@MaxLength(100)
@IsEmail()
@IsString()
@IsNotEmpty()
email:string|undefined;
}
