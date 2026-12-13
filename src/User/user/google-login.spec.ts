import { ForbiddenException, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { UserService } from './user.service';
import { verifyGoogleToken } from './google-token';
import { UserRoles } from 'src/utils/enums/userRole.enum';

const future = String(Math.floor(Date.now() / 1000) + 3600);
const good = { aud: 'cid', iss: 'https://accounts.google.com', email: 'a@gmail.com', email_verified: 'true', exp: future, name: 'Ali' };
const fakeFetch = (body: any, ok = true): any => jest.fn().mockResolvedValue({ ok, json: async () => body });

describe('verifyGoogleToken', () => {
  it('accepts a token made for our app with a confirmed email', async () => {
    expect(await verifyGoogleToken('t', 'cid', fakeFetch(good))).toMatchObject({ email: 'a@gmail.com', name: 'Ali' });
  });
  it.each([
    ['other app', { ...good, aud: 'other' }],
    ['not from Google', { ...good, iss: 'evil.com' }],
    ['email not confirmed', { ...good, email_verified: 'false' }],
    ['expired', { ...good, exp: '1' }],
    ['no email', { ...good, email: '' }],
  ])('rejects %s', async (_n, body) => {
    await expect(verifyGoogleToken('t', 'cid', fakeFetch(body))).rejects.toBeInstanceOf(UnauthorizedException);
  });
  it('rejects when Google says the token is bad or is unreachable', async () => {
    await expect(verifyGoogleToken('t', 'cid', fakeFetch({}, false))).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(verifyGoogleToken('t', 'cid', jest.fn().mockRejectedValue(new Error('x')))).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('googleLogin', () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; delete process.env.GOOGLE_CLIENT_ID; });
  function setup(existing: any = null) {
    const repo: any = {
      findOne: jest.fn().mockResolvedValue(existing),
      create: jest.fn((x) => ({ id: 5, ...x })),
      save: jest.fn(async (x) => x),
    };
    const jwt: any = { signAsync: jest.fn().mockResolvedValue('tok') };
    process.env.GOOGLE_CLIENT_ID = 'cid';
    global.fetch = fakeFetch(good);
    return { svc: new UserService(repo, jwt, {} as any, {} as any), repo, jwt };
  }
  it('is off without GOOGLE_CLIENT_ID', async () => {
    const { svc } = setup();
    delete process.env.GOOGLE_CLIENT_ID;
    await expect(svc.googleLogin('t')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
  it('refuses a Google email that has no account here, and creates nothing', async () => {
    const { svc, repo, jwt } = setup();
    await expect(svc.googleLogin('t')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.googleLogin('t')).rejects.toMatchObject({ response: { code: 'GOOGLE_NO_ACCOUNT', email: 'a@gmail.com' } });
    expect(repo.create).not.toHaveBeenCalled();
    expect(repo.save).not.toHaveBeenCalled();
    expect(jwt.signAsync).not.toHaveBeenCalled();
  });
  it('never opens an account for a new Google email, even when the request asks for an instructor', async () => {
    const { svc, repo } = setup();
    // an old client still sending role / signInOnly gets the same refusal: the flags are ignored
    await expect((svc as any).googleLogin('t', 'Instructor', false)).rejects.toMatchObject({ response: { code: 'GOOGLE_NO_ACCOUNT' } });
    expect(repo.create).not.toHaveBeenCalled();
    expect(repo.save).not.toHaveBeenCalled();
  });
  it('logs in an existing verified account without changing it', async () => {
    const user = { id: 9, role: UserRoles.INSTRACTOR, isVerified: true, password: 'old' };
    const { svc, repo, jwt } = setup(user);
    expect(await svc.googleLogin('t')).toEqual({ message: 'Account logged Successfully', token: 'tok' });
    expect(repo.create).not.toHaveBeenCalled();
    expect(repo.save).not.toHaveBeenCalled();
    expect(jwt.signAsync).toHaveBeenCalledWith({ id: 9, role: UserRoles.INSTRACTOR });
  });
  it('confirms an unconfirmed account and throws away its old password', async () => {
    const user: any = { id: 9, role: UserRoles.STUDENT, isVerified: false, password: 'squatter', emailCodeHash: 'h' };
    const { svc } = setup(user);
    await svc.googleLogin('t');
    expect(user.isVerified).toBe(true);
    expect(user.password).not.toBe('squatter');
    expect(user.emailCodeHash).toBeNull();
  });
  it('does not let a suspended account in', async () => {
    const user = { id: 9, role: UserRoles.STUDENT, isVerified: true, suspended: true };
    const { svc } = setup(user);
    await expect(svc.googleLogin('t')).rejects.toBeInstanceOf(ForbiddenException);
  });
});
