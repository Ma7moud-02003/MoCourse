import { IsEmail, IsNotEmpty, IsOptional, IsString, Matches, MaxLength, MinLength } from "class-validator";

/**
 * "I forgot my password": a phone number or an email. A student who gave an email gets the reset link
 * there; a student who gave none is told to ask the admin for a new password.
 */
export class ForgotPasswordDto{
@IsOptional()
@IsString()
@MaxLength(100)
identifier?:string;

// the field the form used before the switch
@IsOptional()
@IsEmail()
@MaxLength(100)
email?:string;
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
