import { BadRequestException } from '@nestjs/common';
import { kindSpec, verifyUploadedAsset } from 'src/common/upload/direct-upload';
import type { CloudinaryService } from 'src/common/cloudinary/cloudinary.service';

/**
 * Check the picture a teacher attached to a question. The browser uploaded it straight to Cloudinary
 * (kind "question"); the public id it sends is only a claim, so the live asset is read back and checked
 * (folder, size, real image bytes) and the URL must be the asset's own URL. Returns what to store.
 */
export async function verifyQuestionImage(
  cloud: Pick<CloudinaryService, 'getAsset' | 'destroyAsset'> | undefined,
  imageUrl: string | null | undefined,
  imagePublicId: string | null | undefined,
): Promise<{ imageUrl: string; imagePublicId: string }> {
  if (!imageUrl || !imagePublicId) throw new BadRequestException('Send both imageUrl and imagePublicId for a question picture');
  if (!cloud) throw new BadRequestException('Pictures are not available right now');
  const spec = kindSpec('question');
  const asset = await cloud.getAsset(imagePublicId, spec.resourceType);
  const ok = await verifyUploadedAsset('question', asset, () => cloud.destroyAsset(imagePublicId));
  if (ok.secureUrl !== imageUrl) throw new BadRequestException('imageUrl does not match the uploaded picture');
  return { imageUrl: ok.secureUrl, imagePublicId: ok.publicId };
}
