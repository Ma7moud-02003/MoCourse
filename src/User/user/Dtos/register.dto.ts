import { IsEmail, IsNotEmpty, IsOptional, IsString, MaxLength, MinLength } from "class-validator";

/**
 * Public student sign-up. The form has two pages: the four names, then the phones and the password.
 * The four names are separate fields and are stored as one full name ("الاسم الرباعي").
 *
 * The phone is the login now, so no confirmation code is sent and the account is created (and signed in)
 * the moment the second page is submitted. The email is optional and only used to reset a forgotten password.
 */
export class RegisterDto{
@IsString()
@IsNotEmpty()
@MaxLength(40)
firstName!:string;

@IsString()
@IsNotEmpty()
@MaxLength(40)
secondName!:string;

@IsString()
@IsNotEmpty()
@MaxLength(40)
thirdName!:string;

@IsString()
@IsNotEmpty()
@MaxLength(40)
fourthName!:string;

@IsString()
@IsNotEmpty()
@MaxLength(20)
phone!:string;

@IsString()
@IsNotEmpty()
@MaxLength(20)
guardianPhone!:string;

@MinLength(6)
@MaxLength(150)
@IsString()
@IsNotEmpty()
password!:string;

@IsOptional()
@IsEmail()
@MaxLength(100)
email?:string;

// an older client may still send these two; public sign-up never reads them
@IsOptional()
role?:string;

@IsOptional()
avatar?:string;
}
