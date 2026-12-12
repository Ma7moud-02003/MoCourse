import { IsEmail, IsNotEmpty, IsString, Matches, MaxLength, MinLength } from "class-validator";

export class ForgotPasswordDto{
@MaxLength(100)
@IsEmail()
@IsString()
@IsNotEmpty()
email:string|undefined;
}

export class ResetPasswordDto{
@Matches(/^[a-f0-9]{64}$/)
token:string|undefined;

@MinLength(6)
@MaxLength(150)
@IsString()
@IsNotEmpty()
password:string|undefined;
}
