import { BadRequestException, PayloadTooLargeException } from '@nestjs/common';
import { UserRoles } from 'src/utils/enums/userRole.enum';
import { pdfMaxBytes, videoMaxBytes } from './upload.config';
import { MAX_PAYMENT_PROOF_BYTES, MAX_THUMBNAIL_BYTES, hasImageSignature } from 'src/utils/upload-validation';

/**
 * Direct browser -> Cloudinary uploads. Vercel rejects any API request body over ~4.5 MB, so files
 * bigger than that can never pass through the Nest app. Instead the browser asks /api/upload/sign for a
 * signed upload, posts the file straight to Cloudinary, then calls the matching attach endpoint with the
 * public_id. The attach endpoint re-fetches the asset from Cloudinary and validates it here before saving.
 */

export type UploadKind = 'video' | 'pdf' | 'book-pdf' | 'cover' | 'proof' | 'question' | 'homework';

export interface UploadKindSpec {
  folder: string;
  resourceType: 'image' | 'video' | 'raw';
  /** Cloudinary delivery type; 'authenticated' keeps videos private (signed playback). */
  type?: 'authenticated';
  maxBytes: () => number;
  roles: UserRoles[];
}

export const UPLOAD_KINDS: Record<UploadKind, UploadKindSpec> = {
  video: {
    folder: 'course/vidoes', // same folder the old flow used (spelling kept so old and new files sit together)
    resourceType: 'video',
    type: 'authenticated',
    maxBytes: videoMaxBytes,
    roles: [UserRoles.INSTRACTOR, UserRoles.ADMIN],
  },
  pdf: {
    folder: 'course/pdfs',
    resourceType: 'raw',
    maxBytes: pdfMaxBytes,
    roles: [UserRoles.INSTRACTOR, UserRoles.ADMIN],
  },
  // a library book's PDF: stored as authenticated, so the plain address opens nothing and the API hands out
  // a signed address that expires (BooksService). Its own folder keeps it apart from the lesson PDFs, which
  // are still uploaded and delivered the old public way.
  'book-pdf': {
    folder: 'books/pdfs',
    resourceType: 'raw',
    type: 'authenticated',
    maxBytes: pdfMaxBytes,
    roles: [UserRoles.INSTRACTOR, UserRoles.ADMIN],
  },
  cover: {
    folder: 'course/images',
    resourceType: 'image',
    maxBytes: () => MAX_THUMBNAIL_BYTES,
    roles: [UserRoles.INSTRACTOR, UserRoles.ADMIN],
  },
  question: {
    folder: 'exam/images',
    resourceType: 'image',
    maxBytes: () => MAX_THUMBNAIL_BYTES,
    roles: [UserRoles.INSTRACTOR, UserRoles.ADMIN],
  },
  proof: {
    folder: 'course/images',
    resourceType: 'image',
    maxBytes: () => MAX_PAYMENT_PROOF_BYTES,
    roles: [UserRoles.STUDENT],
  },
  // a photo of a student's homework solution: a phone camera picture, so the payment-proof cap
  homework: {
    folder: 'homework/images',
    resourceType: 'image',
    maxBytes: () => MAX_PAYMENT_PROOF_BYTES,
    roles: [UserRoles.STUDENT],
  },
};

export function kindSpec(kind: string): UploadKindSpec {
  const spec = UPLOAD_KINDS[kind as UploadKind];
  if (!spec) throw new BadRequestException('Unknown upload kind');
  return spec;
}

/** A role check that runs per request, so one endpoint serves teachers (video/pdf/cover) and students (proof). */
export function assertRoleForKind(kind: string, role: UserRoles | undefined) {
  const spec = kindSpec(kind);
  if (!role || !spec.roles.includes(role)) throw new BadRequestException('You are not allowed to upload this kind of file');
  return spec;
}

/** First bytes of an asset, for content sniffing without downloading the file. */
async function readAssetHeader(url: string, bytes: number): Promise<Buffer> {
  const res = await fetch(url, { headers: { Range: `bytes=0-${bytes - 1}` } });
  if (!res.ok && res.status !== 206) throw new BadRequestException('Uploaded file could not be read back');
  return Buffer.from(await res.arrayBuffer());
}

export interface VerifiedAsset {
  publicId: string;
  secureUrl: string;
  bytes: number;
  format?: string | null;
  /** videos only */
  durationSeconds?: number | null;
}

/**
 * Validate an asset the browser uploaded directly, before it is saved on a lesson/course/purchase.
 * Checks the live asset at Cloudinary: right folder/type, size within the cap, and real content
 * (PDF header for PDFs, image signature for covers/proofs). Over-size or wrong-content assets are
 * deleted again via destroyAsset and the request fails.
 */
export async function verifyUploadedAsset(
  kind: UploadKind,
  asset: {
    publicId: string;
    secureUrl?: string | null;
    bytes?: number | null;
    format?: string | null;
    durationSeconds?: number | null;
    folder?: string | null;
    resourceType?: string | null;
    type?: string | null;
  },
  destroy: () => Promise<unknown>,
): Promise<VerifiedAsset> {
  const spec = kindSpec(kind);
  const fail = async (message: string, tooLarge = false): Promise<never> => {
    await destroy().catch(() => undefined);
    if (tooLarge) throw new PayloadTooLargeException(message);
    throw new BadRequestException(message);
  };
  if (!asset || !asset.publicId) throw new BadRequestException('Upload not found');
  if (asset.resourceType && asset.resourceType !== spec.resourceType) await fail('Uploaded file has the wrong type');
  if (spec.type && asset.type && asset.type !== spec.type) await fail('Uploaded file has the wrong type');
  if (asset.folder && asset.folder !== spec.folder) await fail('Uploaded file is not in the expected folder');
  // the folder param is part of the signature, and Cloudinary prefixes it onto the public_id: both must agree
  if (!asset.publicId.startsWith(spec.folder + '/')) await fail('Uploaded file is not in the expected folder');
  if (!asset.secureUrl) await fail('Uploaded file has no download URL');
  const size = asset.bytes ?? 0;
  if (size <= 0) await fail('Uploaded file is empty');
  if (size > spec.maxBytes()) await fail('File is too large', true);
  if (kind === 'pdf' || kind === 'book-pdf') {
    const header = (await readAssetHeader(asset.secureUrl!, 4)).subarray(0, 4).toString('latin1');
    if (header !== '%PDF') await fail('This lessen type acccept only Pdf');
  }
  if (kind === 'cover' || kind === 'proof' || kind === 'question' || kind === 'homework') {
    const header = await readAssetHeader(asset.secureUrl!, 12);
    if (!hasImageSignature(header)) await fail('Image must be a png, jpg, gif or webp image');
  }
  return {
    publicId: asset.publicId,
    secureUrl: asset.secureUrl!,
    bytes: size,
    format: asset.format,
    durationSeconds: asset.durationSeconds,
  };
}
