import { UnauthorizedException, ServiceUnavailableException } from '@nestjs/common';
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
  it('creates a verified student for a new Google email', async () => {
    const { svc, repo } = setup();
    expect(await svc.googleLogin('t')).toEqual({ message: 'Account logged Successfully', token: 'tok' });
    const made = repo.create.mock.calls[0][0];
    expect(made).toMatchObject({ email: 'a@gmail.com', fullName: 'Ali', role: UserRoles.STUDENT, isVerified: true });
    expect(made.password).not.toBe('');
  });
  it('can create an instructor but never an admin', async () => {
    const a = setup();
    await a.svc.googleLogin('t', 'Instructor');
    expect(a.repo.create.mock.calls[0][0].role).toBe(UserRoles.INSTRACTOR);
    const b = setup();
    await b.svc.googleLogin('t', 'admin');
    expect(b.repo.create.mock.calls[0][0].role).toBe(UserRoles.STUDENT);
  });
  it('logs in an existing verified account without changing it', async () => {
    const user = { id: 9, role: UserRoles.INSTRACTOR, isVerified: true, password: 'old' };
    const { svc, repo, jwt } = setup(user);
    await svc.googleLogin('t', 'student');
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
});
