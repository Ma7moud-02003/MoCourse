import { IsOptional, ValidateIf, IsNumber, IsString, Length, Max, Min } from "class-validator";
import { Type } from "class-transformer";

export class UpdateSectionDto{
    @IsOptional()
    @Length(5,150)
    @IsString()
    title!:string;
 
    @IsOptional()
    @IsNumber()
    @Min(0)
    @Max(1000)
    order!:number;

    


    // price of buying this section alone (EGP); empty or 0 = not sold on its own
    // 0 or null clears it; any other value must be 10..10000
    @ValidateIf((_o,v)=>v!==undefined&&v!==null&&Number(v)!==0)
    @Type(()=>Number)
    @IsNumber()
    @Min(10)
    @Max(10000)
    price?:number|null;

    // optional discounted price, must be below price
    // 0 or null clears it; any other value must be 10..10000
    @ValidateIf((_o,v)=>v!==undefined&&v!==null&&Number(v)!==0)
    @Type(()=>Number)
    @IsNumber()
    @Min(10)
    @Max(10000)
    discountPrice?:number|null;
}
