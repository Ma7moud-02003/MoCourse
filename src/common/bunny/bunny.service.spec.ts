import { createHmac } from 'crypto';
import { BunnyService, base64Url, sha256Hex } from './bunny.service';

const cfg: Record<string, string> = {
  BUNNY_LIBRARY_ID: '123',
  BUNNY_LIBRARY_API_KEY: 'libkey',
  BUNNY_CDN_HOSTNAME: 'vz-abc.b-cdn.net',
  BUNNY_TOKEN_KEY: 'tokkey',
};
const make = (over: Record<string, string> = {}) => new BunnyService({ get: (k: string) => ({ ...cfg, ...over })[k] } as any);
const GUID = '11111111-2222-3333-4444-555555555555';

describe('BunnyService', () => {
  afterEach(() => jest.restoreAllMocks());

  it('is configured only when every setting is present', () => {
    expect(make().isConfigured()).toBe(true);
    expect(make({ BUNNY_TOKEN_KEY: '' }).isConfigured()).toBe(false);
  });

  it('builds an HS256 path-token HLS link that expires and covers the video folder', () => {
    const now = 1_700_000_000_000;
    const url = make().playbackUrl(GUID, now);
    const expires = 1_700_000_000 + 7200;
    const token = 'HS256-' + base64Url(createHmac('sha256', 'tokkey').update(`/${GUID}/${expires}token_ignore_params=true&token_path=/${GUID}/`).digest());
    expect(url).toBe(`https://vz-abc.b-cdn.net/bcdn_token=${token}&token_ignore_params=true&token_path=%2F${GUID}%2F&expires=${expires}/${GUID}/playlist.m3u8`);
    expect(token).not.toMatch(/[+/=]/);
  });

  it('honours BUNNY_TOKEN_TTL_SECONDS', () => {
    const url = make({ BUNNY_TOKEN_TTL_SECONDS: '600' }).playbackUrl(GUID, 1_000_000);
    expect(url).toContain(`&expires=${1000 + 600}/`);
  });

  it('creates the video and returns a TUS signature for that video only', async () => {
    const fetchMock = jest.spyOn(global, 'fetch' as any).mockResolvedValue({ ok: true, json: async () => ({ guid: GUID }) } as any);
    const out = await make().createUpload('t');
    expect(fetchMock.mock.calls[0][0]).toBe('https://video.bunnycdn.com/library/123/videos');
    expect(out.videoId).toBe(GUID);
    expect(out.signature).toBe(sha256Hex(`123libkey${out.expire}${GUID}`));
    expect(JSON.stringify(out)).not.toContain('libkey');
  });

  it('rejects ids that are not guids before calling Bunny', async () => {
    const fetchMock = jest.spyOn(global, 'fetch' as any);
    await expect(make().getVideo('../etc')).rejects.toThrow();
    expect(await make().deleteVideo('x')).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
