import { CourseSellMode } from 'src/utils/enums/sellMode.enum';
import { Transform, Type } from "class-transformer";
import { IsArray, IsBoolean, IsEnum, IsOptional, ValidateIf, IsNumber, IsString, Length, MaxLength, Min,Max } from "class-validator";
import { CourseLevel } from "src/utils/enums/level.enum";

export class UpdateCouurseDto{

    @IsOptional()
    @IsString()
    @Length(5,150)
    title!:string;


    
    @IsArray()
     @IsOptional()
    requirements!: string[];

    @IsOptional()
    @IsString()
    @Length(20,4000)
    describtion!:string;

    @IsOptional()
    @IsNumber()
    @Min(100)
    @Max(10000)
    @Type(()=>Number)
    price!:number;

    @IsOptional()
    @IsNumber()
    @Min(5)
    @Max(1000)
    @Type(()=>Number)
    duration!:number;
    
    @IsOptional()
    @IsArray()
    covers!:string[];


    // null / "" / "null" / 0 removes the discount; any other value must be 100..10000
    @IsOptional()
    @Transform(({ value }) => (value === undefined ? undefined : value === null || value === '' || value === 'null' ? 0 : Number(value)))
    @ValidateIf((o) => o.discountPrice !== 0)
    @Min(100)
    @Max(10000)
    @IsNumber()
    discountPrice!:number|null

    @IsOptional()
    @IsBoolean()
      @Type(()=>Boolean)
    isPublished!:boolean

    @IsOptional()
    @IsEnum(CourseLevel)
    level!:CourseLevel

    @IsOptional()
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

    // the teacher's WhatsApp group invite link (checked in the service); empty text removes it
    @IsOptional()
    @IsString()
    @MaxLength(200)
    whatsappGroupUrl?: string;
}
