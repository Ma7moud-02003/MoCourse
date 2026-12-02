import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, createHmac } from 'crypto';

/**
 * Bunny Stream: video upload (TUS, straight from the browser), status checks, delete, and token-signed playback.
 * Images, PDFs and payment proofs stay on Cloudinary. A lesson's video is stored as videoUrl = "bunny:<videoGuid>"
 * and videoPublicId = "<videoGuid>"; playback links are built per request, only after the lesson access check.
 *
 * Env: BUNNY_LIBRARY_ID, BUNNY_LIBRARY_API_KEY, BUNNY_CDN_HOSTNAME (vz-xxxx.b-cdn.net), BUNNY_TOKEN_KEY
 * (Security tab > CDN token authentication key). Optional: BUNNY_TOKEN_TTL_SECONDS (default 7200).
 */
export const BUNNY_URL_PREFIX = 'bunny:';
const API = 'https://video.bunnycdn.com';
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface BunnyVideoInfo {
  guid: string;
  /** 0 created, 1 uploaded, 2 processing, 3 transcoding, 4 finished, 5 error, 6 upload failed */
  status: number;
  durationSeconds: number | null;
  bytes: number;
}

export const sha256Hex = (s: string) => createHash('sha256').update(s).digest('hex');
export const base64Url = (b: Buffer) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

@Injectable()
export class BunnyService {
  constructor(private config: ConfigService) {}

  private get libraryId() { return this.config.get<string>('BUNNY_LIBRARY_ID') ?? ''; }
  private get apiKey() { return this.config.get<string>('BUNNY_LIBRARY_API_KEY') ?? ''; }
  private get cdnHost() { return this.config.get<string>('BUNNY_CDN_HOSTNAME') ?? ''; }
  private get tokenKey() { return this.config.get<string>('BUNNY_TOKEN_KEY') ?? ''; }
  private get ttl() {
    const n = Number(this.config.get<string>('BUNNY_TOKEN_TTL_SECONDS'));
    return Number.isSafeInteger(n) && n >= 60 ? n : 7200;
  }

  /** True when every setting is present. When false the app keeps using Cloudinary for videos. */
  public isConfigured() {
    return !!(this.libraryId && this.apiKey && this.cdnHost && this.tokenKey);
  }

  public static isBunnyUrl(url?: string | null) {
    return !!url && url.startsWith(BUNNY_URL_PREFIX);
  }

  public static isGuid(id: string) {
    return GUID.test(id);
  }

  private async call(path: string, init: RequestInit = {}) {
    if (!this.isConfigured()) throw new ServiceUnavailableException('Video hosting is not configured');
    return fetch(`${API}/library/${this.libraryId}${path}`, {
      ...init,
      headers: { AccessKey: this.apiKey, accept: 'application/json', 'content-type': 'application/json', ...(init.headers ?? {}) },
    });
  }

  /**
   * Create an empty video object and the signed TUS upload for it. The browser uploads the file straight to
   * Bunny (API never sees the bytes). The signature is valid for one video id and one hour.
   */
  public async createUpload(title: string) {
    const res = await this.call('/videos', { method: 'POST', body: JSON.stringify({ title: title.slice(0, 200) }) });
    if (!res.ok) throw new ServiceUnavailableException('Could not start the video upload');
    const { guid } = (await res.json()) as { guid: string };
    const expire = Math.floor(Date.now() / 1000) + 3600;
    return {
      provider: 'bunny' as const,
      videoId: guid,
      libraryId: this.libraryId,
      expire,
      signature: sha256Hex(`${this.libraryId}${this.apiKey}${expire}${guid}`),
      tusUrl: `${API}/tusupload`,
    };
  }

  /** Read one video back from Bunny. A guid the client sends is only a claim until Bunny confirms it. */
  public async getVideo(guid: string): Promise<BunnyVideoInfo> {
    if (!BunnyService.isGuid(guid)) throw new BadRequestException('Upload not found at the media provider');
    const res = await this.call(`/videos/${guid}`);
    if (!res.ok) throw new BadRequestException('Upload not found at the media provider');
    const v: any = await res.json();
    return {
      guid: v.guid,
      status: Number(v.status ?? 0),
      durationSeconds: typeof v.length === 'number' && v.length > 0 ? Math.round(v.length) : null,
      bytes: Number(v.storageSize ?? 0),
    };
  }

  /** Best-effort delete. Never throws; returns true when Bunny accepted it. */
  public async deleteVideo(guid: string): Promise<boolean> {
    if (!BunnyService.isGuid(guid)) return false;
    try {
      const res = await this.call(`/videos/${guid}`, { method: 'DELETE' });
      return res.ok;
    } catch (e) {
      console.error('bunny cleanup failed for', guid, e);
      return false;
    }
  }

  /**
   * Time-limited HLS link (Bunny "advanced" token: HS256). One token covers the whole /<guid>/ folder (playlist
   * and segments) and sits in the URL path, so relative segment requests carry it automatically.
   * token_ignore_params=true lets the player add its own query parameters without breaking the signature.
   * Signed text: token_path + expires + "token_ignore_params=true&token_path=" + token_path (checked against
   * the link Bunny's own API returns for a video). Needs "Token Authentication" ON on the library's pull zone.
   */
  public playbackUrl(guid: string, now = Date.now()): string {
    const expires = Math.floor(now / 1000) + this.ttl;
    const tokenPath = `/${guid}/`;
    const signed = `${tokenPath}${expires}token_ignore_params=true&token_path=${tokenPath}`;
    const token = `HS256-${base64Url(createHmac('sha256', this.tokenKey).update(signed).digest())}`;
    return `https://${this.cdnHost}/bcdn_token=${token}&token_ignore_params=true&token_path=${encodeURIComponent(tokenPath)}&expires=${expires}/${guid}/playlist.m3u8`;
  }
}
