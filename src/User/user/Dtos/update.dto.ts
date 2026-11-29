import {  IsOptional, IsString, MaxLength, MinLength } from "class-validator";


export class UpdateUserDto{
@IsOptional()
@MaxLength(100)
@IsString() 
fullName:string|undefined;



@MinLength(6)
@MaxLength(150)
@IsString() 
@IsOptional()
password:string|undefined;

// needed when a user changes his own password (not used by the admin route)
@MaxLength(150)
@IsString()
@IsOptional()
currentPassword:string|undefined;

// instead of currentPassword: a fresh Google token, for accounts that signed up with Google
@MaxLength(4000)
@IsString()
@IsOptional()
googleCredential:string|undefined;

}
