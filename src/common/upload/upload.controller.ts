import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { IsIn } from 'class-validator';
import { AuthGuard } from 'src/common/Guards/auth.guard';
import { CloudinaryService } from 'src/common/cloudinary/cloudinary.service';
import { Payload } from 'src/common/Decorators/payload.decorator';
import * as paylodType from 'src/utils/types/paylod.type';
import { assertRoleForKind, kindSpec } from './direct-upload';
import type { UploadKind } from './direct-upload';

export class SignUploadDto {
  @IsIn(['video', 'pdf', 'cover', 'proof'])
  kind!: UploadKind;
}

/**
 * Direct uploads: the browser POSTs the file straight to Cloudinary with these signed fields, then calls
 * the matching attach endpoint (lesson/course/purchase) with the public_id. The API never touches the
 * bytes, so Vercel's ~4.5 MB request-body limit no longer applies.
 */
@Controller('api/upload')
export class UploadController {
  constructor(private cloudinaryService: CloudinaryService) {}

  @Post('sign')
  @UseGuards(AuthGuard)
  sign(@Body() body: SignUploadDto, @Payload() payload: paylodType.PayloadType) {
    const spec = assertRoleForKind(body?.kind, payload?.role);
    const signed = this.cloudinaryService.createUploadSignature({
      folder: spec.folder,
      resourceType: spec.resourceType,
      ...(spec.type ? { type: spec.type } : {}),
    });
    return { ...signed, kind: body.kind, maxBytes: spec.maxBytes() };
  }
}

export { kindSpec };
