import { Module } from '@nestjs/common';
import { CloudinaryModule } from 'src/common/cloudinary/cloudinary.module';
import { CommonModule } from 'src/common/common.module';
import { UploadController } from './upload.controller';

@Module({
  imports: [CommonModule, CloudinaryModule],
  controllers: [UploadController],
})
export class UploadModule {}
