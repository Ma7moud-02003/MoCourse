import { IsNotEmpty, IsNumber, IsString, Length, Max, Min, IsOptional } from "class-validator";
import { Type } from "class-transformer";

export class SectionDto{
    @IsNotEmpty()
    @Length(5,150)
    @IsString()
    title!:string;
 
    @IsNotEmpty()
    @IsNumber()
    @Min(0)
    @Max(1000)
    order!:number;

    @IsNotEmpty()
    @IsNumber()
    @Min(0)
    @Max(10000)
    courseId!:number;


    // price of buying this section alone (EGP); empty or 0 = not sold on its own
    @IsOptional()
    @Type(()=>Number)
    @IsNumber()
    @Min(10)
    @Max(10000)
    price?:number|null;

    // optional discounted price, must be below price
    @IsOptional()
    @Type(()=>Number)
    @IsNumber()
    @Min(10)
    @Max(10000)
    discountPrice?:number|null;
}
