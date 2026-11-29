import { IsIn, IsNotEmpty, IsOptional, IsString, MaxLength } from "class-validator";

export class FacebookLoginDto{
// the access token Facebook gives the browser after the user logs in
@MaxLength(4096)
@IsString()
@IsNotEmpty()
accessToken:string|undefined;

// only used when this Facebook account is new: which kind of account to create (default student)
@IsOptional()
@IsIn(['student','Instructor'])
role?:string;
}
