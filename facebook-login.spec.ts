import { ServiceUnavailableException, UnauthorizedException, UnprocessableEntityException } from '@nestjs/common';
import { UserService } from './user.service';
import { verifyFacebookToken } from './facebook-token';
import { UserRoles } from 'src/utils/enums/userRole.enum';

const dbgOk = { data: { is_valid: true, app_id: 'app1', user_id: '77', expires_at: Math.floor(Date.now() / 1000) + 3600 } };
const meOk = { id: '77', name: 'Omar', email: 'o@x.com' };
// answers debug_token first, then me
const fakeFetch = (dbg: any, me: any, ok = true): any =>
  jest.fn().mockImplementation(async (url: string) => ({ ok, json: async () => (String(url).includes('debug_token') ? dbg : me) }));

describe('verifyFacebookToken', () => {
  it('accepts a valid token made for our app and returns the profile', async () => {
    expect(await verifyFacebookToken('t', 'app1', 's', fakeFetch(dbgOk, meOk))).toEqual({ id: '77', name: 'Omar', email: 'o@x.com' });
  });
  it('accepts a token that never expires (expires_at 0)', async () => {
    const dbg = { data: { ...dbgOk.data, expires_at: 0 } };
    await expect(verifyFacebookToken('t', 'app1', 's', fakeFetch(dbg, meOk))).resolves.toBeDefined();
  });
  it('gives email null when Facebook shares none', async () => {
    const r = await verifyFacebookToken('t', 'app1', 's', fakeFetch(dbgOk, { id: '77', name: 'Omar' }));
    expect(r.email).toBeNull();
  });
  it.each([
    ['token made for another app', { data: { ...dbgOk.data, app_id: 'other' } }, meOk],
    ['token not valid', { data: { ...dbgOk.data, is_valid: false } }, meOk],
    ['token expired', { data: { ...dbgOk.data, expires_at: 1 } }, meOk],
    ['no user in the token', { data: { is_valid: true, app_id: 'app1' } }, meOk],
    ['profile of another person', dbgOk, { ...meOk, id: '99' }],
  ])('rejects %s', async (_n, dbg, me) => {
    await expect(verifyFacebookToken('t', 'app1', 's', fakeFetch(dbg, me))).rejects.toBeInstanceOf(UnauthorizedException);
  });
  it('rejects when Facebook says the token is bad or is unreachable', async () => {
    await expect(verifyFacebookToken('t', 'app1', 's', fakeFetch({}, {}, false))).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(verifyFacebookToken('t', 'app1', 's', jest.fn().mockRejectedValue(new Error('x')))).rejects.toBeInstanceOf(UnauthorizedException);
  });
});

describe('facebookLogin', () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; delete process.env.FACEBOOK_APP_ID; delete process.env.FACEBOOK_APP_SECRET; });
  function setup(me: any = meOk, existing: any = null) {
    const repo: any = { findOne: jest.fn().mockResolvedValue(existing), create: jest.fn((x) => ({ id: 5, ...x })), save: jest.fn(async (x) => x) };
    const jwt: any = { signAsync: jest.fn().mockResolvedValue('tok') };
    process.env.FACEBOOK_APP_ID = 'app1';
    process.env.FACEBOOK_APP_SECRET = 's';
    global.fetch = fakeFetch(dbgOk, me);
    return { svc: new UserService(repo, jwt, {} as any, {} as any), repo, jwt };
  }
  it('is off without the app id and secret', async () => {
    const { svc } = setup();
    delete process.env.FACEBOOK_APP_SECRET;
    await expect(svc.facebookLogin('t')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
  it('creates a verified student for a new Facebook email', async () => {
    const { svc, repo } = setup();
    expect(await svc.facebookLogin('t')).toEqual({ message: 'Account logged Successfully', token: 'tok' });
    expect(repo.create.mock.calls[0][0]).toMatchObject({ email: 'o@x.com', fullName: 'Omar', role: UserRoles.STUDENT, isVerified: true });
  });
  it('can create an instructor but never an admin', async () => {
    const a = setup();
    await a.svc.facebookLogin('t', 'Instructor');
    expect(a.repo.create.mock.calls[0][0].role).toBe(UserRoles.INSTRACTOR);
    const b = setup();
    await b.svc.facebookLogin('t', 'admin');
    expect(b.repo.create.mock.calls[0][0].role).toBe(UserRoles.STUDENT);
  });
  it('no email from Facebook: nothing is created, answer is 422 with the name', async () => {
    const { svc, repo } = setup({ id: '77', name: 'Omar' });
    await expect(svc.facebookLogin('t')).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(svc.facebookLogin('t')).rejects.toMatchObject({ response: { code: 'FACEBOOK_EMAIL_REQUIRED', name: 'Omar' } });
    expect(repo.create).not.toHaveBeenCalled();
    expect(repo.save).not.toHaveBeenCalled();
  });
  it('logs in an existing verified account without changing it', async () => {
    const user = { id: 9, role: UserRoles.INSTRACTOR, isVerified: true, password: 'old' };
    const { svc, repo, jwt } = setup(meOk, user);
    await svc.facebookLogin('t', 'student');
    expect(repo.save).not.toHaveBeenCalled();
    expect(jwt.signAsync).toHaveBeenCalledWith({ id: 9, role: UserRoles.INSTRACTOR });
  });
});
