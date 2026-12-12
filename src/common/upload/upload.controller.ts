import { Body, Controller, Optional, Post, UseGuards } from '@nestjs/common';
import { IsIn } from 'class-validator';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { BunnyService } from 'src/common/bunny/bunny.service';
import { CloudinaryService } from 'src/common/cloudinary/cloudinary.service';
import { Payload } from 'src/common/Decorators/payload.decorator';
import * as paylodType from 'src/utils/types/paylod.type';
import { assertRoleForKind, kindSpec } from './direct-upload';
import type { UploadKind } from './direct-upload';

export class SignUploadDto {
  @IsIn(['video', 'pdf', 'book-pdf', 'cover', 'proof', 'question', 'homework'])
  kind!: UploadKind;
}

/**
 * Direct uploads: the browser POSTs the file straight to Cloudinary with these signed fields, then calls
 * the matching attach endpoint (lesson/course/purchase) with the public_id. The API never touches the
 * bytes, so Vercel's ~4.5 MB request-body limit no longer applies.
 */
@Controller('api/upload')
export class UploadController {
  constructor(private cloudinaryService: CloudinaryService, @Optional() private bunnyService?: BunnyService) {}

  @Post('sign')
  @UseGuards(AuthGuard)
  async sign(@Body() body: SignUploadDto, @Payload() payload: paylodType.PayloadType) {
    const spec = assertRoleForKind(body?.kind, payload?.role);
    if (body.kind === 'video' && this.bunnyService?.isConfigured()) {
      // videos go to Bunny Stream (TUS upload from the browser); everything else stays on Cloudinary
      const upload = await this.bunnyService.createUpload(`lesson-video-${payload.id}-${Date.now()}`);
      return { ...upload, kind: body.kind, maxBytes: spec.maxBytes() };
    }
    const signed = this.cloudinaryService.createUploadSignature({
      folder: spec.folder,
      resourceType: spec.resourceType,
      ...(spec.type ? { type: spec.type } : {}),
    });
    return { ...signed, kind: body.kind, maxBytes: spec.maxBytes() };
  }
}

export { kindSpec };
