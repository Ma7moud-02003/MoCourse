import { IsString, Length } from 'class-validator';

export class CommunityBodyDto {
  @IsString()
  @Length(1, 1000)
  body!: string;
}
