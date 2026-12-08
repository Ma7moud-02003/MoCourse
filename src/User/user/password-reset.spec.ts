import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { UserService } from './user.service';
import { frontendBaseUrl, hashResetToken, isResetTokenShape, newResetToken, resetTokenMatches } from './password-reset';

function build(user: any | null, mailOk = true) {
  const repo: any = { findOne: jest.fn(async () => user), save: jest.fn(async (u: any) => u) };
  const sent: any[] = [];
  const mail: any = { isConfigured: () => true, send: jest.fn(async (to: string, s: string, t: string) => { if (!mailOk) throw new Error('smtp'); sent.push({ to, s, t }); }) };
  return { svc: new UserService(repo, {} as any, {} as any, {} as any, mail), repo, sent, mail };
}
const newUser = (extra: any = {}) => ({ id: 1, email: 'a@b.com', suspended: false, password: 'old', passwordResetHash: null, passwordResetExpiresAt: null, passwordResetSentAt: null, ...extra });

describe('reset token helpers', () => {
  it('makes 64 hex chars, stores only a matching hash', () => {
    const t = newResetToken();
    expect(isResetTokenShape(t)).toBe(true);
    expect(hashResetToken(t)).not.toBe(t);
    expect(resetTokenMatches(t, hashResetToken(t))).toBe(true);
    expect(resetTokenMatches(newResetToken(), hashResetToken(t))).toBe(false);
    expect(isResetTokenShape('abc')).toBe(false);
  });
  it('link base comes from config, never localhost when a real origin exists', () => {
    expect(frontendBaseUrl({ FRONTEND_URL: 'https://a.com/' } as any)).toBe('https://a.com');
    expect(frontendBaseUrl({ CORS_ORIGIN: 'http://localhost:4200, https://site.pages.dev' } as any)).toBe('https://site.pages.dev');
    expect(frontendBaseUrl({} as any)).toBe('http://localhost:4200');
  });
});

describe('forgotPassword', () => {
  it('unknown email: same answer, nothing sent', async () => {
    const { svc, sent } = build(null);
    expect(await svc.forgotPassword('x@y.com')).toEqual({ message: expect.any(String) });
    expect(sent).toHaveLength(0);
  });
  it('known email: stores only the hash, emails a link with the token, valid about one hour', async () => {
    const u = newUser();
    const { svc, sent } = build(u);
    await svc.forgotPassword('a@b.com');
    const token = /token=([a-f0-9]{64})/.exec(sent[0].t)![1];
    expect(u.passwordResetHash).toBe(hashResetToken(token));
    const ms = (u.passwordResetExpiresAt as any).getTime() - Date.now();
    expect(ms).toBeGreaterThan(59 * 60 * 1000); expect(ms).toBeLessThanOrEqual(60 * 60 * 1000);
  });
  it('suspended account and a request within a minute send nothing', async () => {
    const a = build(newUser({ suspended: true })); await a.svc.forgotPassword('a@b.com'); expect(a.sent).toHaveLength(0);
    const b = build(newUser({ passwordResetSentAt: new Date() })); await b.svc.forgotPassword('a@b.com'); expect(b.sent).toHaveLength(0);
  });
  it('a failed send clears the token and says so', async () => {
    const u = newUser();
    const { svc } = build(u, false);
    await expect(svc.forgotPassword('a@b.com')).rejects.toThrow(ServiceUnavailableException);
    expect(u.passwordResetHash).toBeNull();
  });
});

describe('resetPassword', () => {
  const token = newResetToken();
  const live = () => newUser({ passwordResetHash: hashResetToken(token), passwordResetExpiresAt: new Date(Date.now() + 60000), isVerified: false });
  it('sets the password, clears the token (once only), confirms the account', async () => {
    const u = live();
    const { svc } = build(u);
    await svc.resetPassword(token, 'newpass1');
    expect(await bcrypt.compare('newpass1', u.password)).toBe(true);
    expect(u.passwordResetHash).toBeNull();
    expect((u as any).isVerified).toBe(true);
  });
  it('expired, unknown, or malformed tokens get the same 400', async () => {
    const expired = live(); expired.passwordResetExpiresAt = new Date(Date.now() - 1);
    await expect(build(expired).svc.resetPassword(token, 'newpass1')).rejects.toThrow(BadRequestException);
    await expect(build(null).svc.resetPassword(token, 'newpass1')).rejects.toThrow(BadRequestException);
    await expect(build(live()).svc.resetPassword('nope', 'newpass1')).rejects.toThrow(BadRequestException);
  });
});
