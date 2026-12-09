import { CourseSellMode } from 'src/utils/enums/sellMode.enum';
import { Transform, Type } from "class-transformer";
import { IsArray, IsBoolean, IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString, Length, Max, MaxLength, Min } from "class-validator";
import { CourseLevel } from "src/utils/enums/level.enum";

    export class CouurseDto{
    @IsNotEmpty()
    @IsString()
    @Length(5,150)
    title!:string;

    @IsNotEmpty()
    @IsString()
    @Length(20,4000)
    describtion!:string;

    @IsNotEmpty()
    @Min(100)
    @Max(10000)
    @IsNumber()
    @Type(()=>Number)
    price!:number;

    @IsNotEmpty()
    @Type(()=>Number)
    @IsNumber()
    @Min(5)
    @Max(1000)
    duration!:number;
    
    @IsNotEmpty()
    @IsArray()
    covers!:string[];


    @Min(100)
    @Max(10000)
    @IsOptional()
    @Type(()=>Number)
    @IsNumber()
    discountPrice!:number

    // optional: a new course is a draft unless the teacher sends isPublished=true
    @IsOptional()
    @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : value))
    @IsBoolean()
    isPublished?:boolean

@IsArray()
 @IsNotEmpty()
  requirements!: string[];

    @IsNotEmpty()
    @IsEnum(CourseLevel)
    level!:CourseLevel

    @IsNotEmpty()
    @IsNumber()
    @Type(()=>Number)
    categoryId!:number

    // direct upload: public_id of a cover the browser sent straight to Cloudinary (used when no file is sent)
    @IsOptional()
    @IsString()
    @MaxLength(300)
    thumbnailPublicId?: string;
    
    // how the course is sold: COURSE (whole only), SECTION (per section only) or BOTH
    @IsOptional()
    @IsEnum(CourseSellMode)
    sellMode?:CourseSellMode;

    // the teacher's WhatsApp group invite link (checked in the service); empty = none
    @IsOptional()
    @IsString()
    @MaxLength(200)
    whatsappGroupUrl?: string;
}
