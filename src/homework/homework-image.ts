import { BadRequestException } from '@nestjs/common';
import { kindSpec, verifyUploadedAsset } from 'src/common/upload/direct-upload';
import type { CloudinaryService } from 'src/common/cloudinary/cloudinary.service';
import type { HomeworkPhoto } from './homework-submission.entity';

/**
 * Check one photo of a student's solution. The browser uploaded it straight to Cloudinary (kind
 * "homework"); the public id it sends back is only a claim, so the live asset is read again and
 * checked (folder, size, real image bytes), and the URL must be the asset's own URL. Returns what
 * to store. A photo that fails the check is deleted again at Cloudinary.
 */
export async function verifyHomeworkImage(
  cloud: Pick<CloudinaryService, 'getAsset' | 'destroyAsset'> | undefined,
  photo: { url?: string | null; publicId?: string | null },
): Promise<HomeworkPhoto> {
  const publicId = photo?.publicId?.trim();
  const url = photo?.url?.trim();
  if (!publicId || !url) throw new BadRequestException('Send both url and publicId for every photo');
  if (!cloud) throw new BadRequestException('Photos are not available right now');
  const spec = kindSpec('homework');
  const asset = await cloud.getAsset(publicId, spec.resourceType);
  const ok = await verifyUploadedAsset('homework', asset, () => cloud.destroyAsset(publicId));
  if (ok.secureUrl !== url) throw new BadRequestException('The photo url does not match the uploaded photo');
  return { url: ok.secureUrl, publicId: ok.publicId };
}
