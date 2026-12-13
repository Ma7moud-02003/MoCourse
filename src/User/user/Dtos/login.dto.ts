import { IsOptional, IsString, MaxLength, MinLength } from "class-validator";

/**
 * Login: the phone number and the password. `identifier` also takes an email, so an account made
 * before the switch (a teacher, an admin) still signs in the same way.
 */
export class LoginDto{
@IsOptional()
@IsString()
@MaxLength(100)
identifier?:string;

// the field the login form used before the switch; kept so an old page still signs in
@IsOptional()
@IsString()
@MaxLength(100)
email?:string;

@MinLength(6)
@MaxLength(150)
@IsString()
password!:string;
}
