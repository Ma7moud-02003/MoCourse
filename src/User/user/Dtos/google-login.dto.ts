import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from "class-validator";

export class GoogleLoginDto{
// the token Google gives the browser after the user picks an account
@MaxLength(4096)
@IsString()
@IsNotEmpty()
credential:string|undefined;

// only used when this Google account is new: which kind of account to create (default student)
@IsOptional()
@IsIn(['student','Instructor'])
role?:string;

// true from the login page: a Google account with no account here is not created, it is sent to sign-up
@IsOptional()
signInOnly?:boolean;
}
