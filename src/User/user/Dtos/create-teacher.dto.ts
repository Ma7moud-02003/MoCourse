import { IsEmail, IsNotEmpty, IsOptional, IsString, MaxLength } from "class-validator";

/**
 * An admin opens a teacher account: name, phone, and an email if the teacher has one.
 * No password is chosen here; the admin sends the teacher a one-use link that sets it.
 */
export class CreateTeacherDto{
@IsString()
@IsNotEmpty()
@MaxLength(100)
fullName!:string;

@IsString()
@IsNotEmpty()
@MaxLength(20)
phone!:string;

@IsOptional()
@IsEmail()
@MaxLength(100)
email?:string;
}
