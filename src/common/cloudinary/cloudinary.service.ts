import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { v2 as cloudinary, UploadApiResponse } from 'cloudinary';
import { Readable } from 'stream';
import { createReadStream } from 'fs';
import { randomBytes } from 'crypto';

/**
 * ALL media provider code (upload, delete, playback links) lives in this one file.
 * To leave Cloudinary later, replace the body of this service and keep these method names.
 *
 * Videos are uploaded as type "authenticated": the plain asset URL answers 401, and only a URL signed
 * with our API secret plays. The signed URL is created per request in videoPlaybackUrl(), and only after
 * the lesson access check passed. A signed URL has no expiry on our plan (expiring tokens need Cloudinary's
 * Advanced plan), so a student can still share a link they were given. See the PR description.
 */
const AUTHENTICATED_VIDEO_MARK = '/video/authenticated/';
const AUTHENTICATED_RAW_MARK = '/raw/authenticated/';

/**
 * true when this stored address points at an authenticated asset (a book PDF uploaded after Dec 12): the
 * plain address opens nothing, only a signed address does. Every file uploaded before that keeps its public
 * address and answers this with false.
 */
export function isAuthenticatedAssetUrl(url?: string | null): boolean {
    return !!url && url.includes(AUTHENTICATED_RAW_MARK);
}

@Injectable()
export class CloudinaryService {
    constructor(public configService:ConfigService){
        cloudinary.config({
            api_key:configService.get<string>('CLOUDINARY_API_KEY'),
            api_secret:configService.get<string>('CLOUDINARY_API_SECRET'),
            cloud_name:configService.get<string>('CLOUDINARY_NAME')

        })

    }

    /**
     * Upload image
     * @param file 
     * @returns urls
     */
    
public uploadFile(
  file: Express.Multer.File,
  folder: string,
  resourceType: 'image' | 'video' | 'raw' = 'image',
): Promise<UploadApiResponse> {
  return new Promise((resolve, reject) => {
    const upload = cloudinary.uploader.upload_stream(
      {
        folder,
        resource_type: resourceType,
      },
      (error, result) => {
        if (error) return reject(error);
        resolve(result as UploadApiResponse);
      },
    );

    Readable.from(file.buffer).pipe(upload);
  });
}


    

    /**
     * Upload a video from a file on disk (chunked, so memory use stays at about one chunk).
     * Returns provider-neutral fields so lesson code never touches Cloudinary types for videos.
     */
    public uploadVideoFromPath(path: string, folder: string): Promise<{ url: string; publicId: string; durationSeconds: number }> {
        return new Promise((resolve, reject) => {
            let input: ReturnType<typeof createReadStream>;
            const out = cloudinary.uploader.upload_chunked_stream(
                { folder, resource_type: 'video', type: 'authenticated' },
                (error, result) => {
                    if (error) {
                        input?.destroy(); // release the file handle on provider failure
                        return reject(error);
                    }
                    const r = result as UploadApiResponse;
                    resolve({ url: r.secure_url, publicId: r.public_id, durationSeconds: Math.round(r.duration) });
                },
            );
            input = createReadStream(path);
            input.on('error', reject);
            input.pipe(out);
        });
    }

    /**
     * The URL a student's player should use for a stored video.
     * New videos (stored as authenticated) get a freshly signed URL. Older videos that were uploaded public
     * keep their stored URL until they are re-uploaded, so nothing already published breaks.
     */
    public videoPlaybackUrl(storedUrl: string | null | undefined, publicId: string | null | undefined): string | null | undefined {
        if (!storedUrl || !publicId || !storedUrl.includes(AUTHENTICATED_VIDEO_MARK)) return storedUrl;
        const ext = /\.([a-z0-9]{2,5})(?:\?.*)?$/i.exec(storedUrl)?.[1];
        return cloudinary.url(publicId, {
            resource_type: 'video',
            type: 'authenticated',
            sign_url: true,
            secure: true,
            ...(ext ? { format: ext.toLowerCase() } : {}),
        });
    }

    /**
     * Signed parameters for a direct browser -> Cloudinary upload (the API never sees the file bytes,
     * so Vercel's ~4.5 MB request limit does not apply). The browser posts the file to uploadUrl with
     * these exact fields; anything not in the signature is rejected by Cloudinary.
     */
    public createUploadSignature(options: { folder: string; resourceType: 'image' | 'video' | 'raw'; type?: 'authenticated' }) {
        const timestamp = Math.round(Date.now() / 1000);
        const publicId = randomBytes(12).toString('hex');
        const params: Record<string, string | number> = {
            folder: options.folder,
            public_id: publicId,
            timestamp,
            ...(options.type ? { type: options.type } : {}),
        };
        const cfg = cloudinary.config();
        const signature = cloudinary.utils.api_sign_request(params, cfg.api_secret as string);
        return {
            cloudName: cfg.cloud_name,
            apiKey: cfg.api_key,
            timestamp,
            signature,
            folder: options.folder,
            publicId,
            resourceType: options.resourceType,
            type: options.type,
            uploadUrl: `https://api.cloudinary.com/v1_1/${cfg.cloud_name}/${options.resourceType}/upload`,
        };
    }

    /**
     * The address of an authenticated file with no signature on it: it names the asset and opens nothing.
     * That is what a book row stores, so a copy of the row can never be used to read the file.
     */
    public protectedRawUrl(publicId: string): string {
        const cfg = cloudinary.config();
        return `https://res.cloudinary.com/${cfg.cloud_name}/raw/authenticated/${publicId}`;
    }

    /**
     * The address the reader should open for one stored PDF.
     *
     * An authenticated file (a book uploaded after the switch) gets a signed download address that expires:
     * Cloudinary signs it with our API secret and refuses it once `expires_at` has passed. It answers range
     * requests, which is what pdf.js needs to page through a big file. The address is made fresh on every
     * request, so a link someone copied dies a few minutes later.
     *
     * A public file (every book added before this change) keeps its stored address, exactly as before.
     */
    public pdfDeliveryUrl(
        storedUrl: string | null | undefined,
        publicId: string | null | undefined,
        ttlSeconds: number,
    ): string | null | undefined {
        if (!storedUrl) return storedUrl;
        if (!publicId || !isAuthenticatedAssetUrl(storedUrl)) return storedUrl;
        const format = /\.([a-z0-9]{2,5})$/i.exec(publicId)?.[1]?.toLowerCase();
        return cloudinary.utils.private_download_url(publicId, format as string, {
            resource_type: 'raw',
            type: 'authenticated',
            ...(format ? { format } : {}),
            expires_at: Math.floor(Date.now() / 1000) + ttlSeconds,
        });
    }

    /**
     * Read back one asset by public_id (Admin API). Used to validate a direct upload before it is saved:
     * a public_id the client sends is only a claim until Cloudinary confirms the asset exists.
     */
    public async getAsset(
        publicId: string,
        resourceType: 'image' | 'video' | 'raw',
        type?: 'authenticated',
    ): Promise<{
        publicId: string;
        secureUrl: string | null;
        bytes: number | null;
        format: string | null;
        durationSeconds: number | null;
        folder: string | null;
        resourceType: string | null;
        type: string | null;
    }> {
        try {
            const r = await cloudinary.api.resource(publicId, {
                resource_type: resourceType,
                ...(type ? { type } : {}),
            });
            return {
                publicId: r.public_id,
                // an authenticated asset's plain address answers 401: the caller gets a signed one it can read
                secureUrl: type === 'authenticated'
                    ? cloudinary.url(r.public_id, { resource_type: resourceType, type: 'authenticated', sign_url: true, secure: true })
                    : (r.secure_url ?? null),
                bytes: typeof r.bytes === 'number' ? r.bytes : null,
                format: r.format ?? null,
                durationSeconds: typeof r.duration === 'number' ? Math.round(r.duration) : null,
                folder: typeof r.asset_folder === 'string' ? r.asset_folder : (typeof r.folder === 'string' ? r.folder : null),
                resourceType: r.resource_type ?? null,
                type: r.type ?? null,
            };
        } catch {
            throw new BadRequestException('Upload not found at the media provider');
        }
    }

    /**
     * Best-effort delete of one asset by its exact public_id. Never throws: a provider problem is only logged,
     * so cleanup can never turn a finished request into an error. Returns true only when the provider said "ok".
     */
    public async destroyAsset(publicId: string, resourceType: 'image' | 'video' | 'raw' = 'image', type?: 'authenticated'): Promise<boolean> {
        if (!publicId) return false;
        try {
            const res = await cloudinary.uploader.destroy(publicId, { resource_type: resourceType, ...(type ? { type } : {}) });
            return res?.result === 'ok';
        } catch (e) {
            console.error('cloudinary cleanup failed for', publicId, e);
            return false;
        }
    }
}
