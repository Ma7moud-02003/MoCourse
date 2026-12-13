import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from "class-validator";

export class GoogleLoginDto{
// the token Google gives the browser after the user picks an account
@MaxLength(4096)
@IsString()
@IsNotEmpty()
credential:string|undefined;

// Kept only so an older frontend that still sends these is not rejected (unknown fields are a 400).
// They are ignored: Google sign-in never creates an account, it only signs in an email that already has one.
@IsOptional()
@IsIn(['student','Instructor'])
role?:string;

@IsOptional()
signInOnly?:boolean;
}
