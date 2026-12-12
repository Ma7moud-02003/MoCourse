import { IsInt, IsNotEmpty, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';

/**
 * What a teacher sends to put a book in the library. Both files were already uploaded by the browser.
 *
 * `courseId` is the course the book belongs to: its students are the only ones who see it.
 * `price` is optional: empty or 0 means free, and then nobody pays anything to read it.
 */
export class CreateBookDto {
  @IsString()
  @Length(3, 150)
  title!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  // the course whose students may see this book (the teacher's own course)
  @IsInt()
  @Min(1)
  courseId!: number;

  // the price in whole pounds. Left out or 0 = free
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000)
  price?: number;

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

/**
 * Changing a book after it is in the library: its course, its price, or its title and description.
 * A field he leaves out keeps its value; `price: 0` (or null) makes the book free again.
 */
export class UpdateBookDto {
  @IsOptional()
  @IsString()
  @Length(3, 150)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  courseId?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000)
  price?: number | null;
}
