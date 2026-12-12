import { IsNotEmpty, IsOptional, IsString, Length, MaxLength } from 'class-validator';

/** What a teacher sends to put a book in the library. Both files were already uploaded by the browser. */
export class CreateBookDto {
  @IsString()
  @Length(3, 150)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  // public_id of the PDF the browser sent straight to Cloudinary (upload kind "pdf")
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  pdfPublicId!: string;

  // public_id of the cover picture (upload kind "cover"); optional
  @IsOptional()
  @IsString()
  @MaxLength(300)
  coverPublicId?: string;
}
