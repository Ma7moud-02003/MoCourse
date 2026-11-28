import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

/** A file the browser uploaded straight to Cloudinary; the public_id is verified before it is saved. */
export class AttachFileDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  publicId!: string;
}
