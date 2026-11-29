import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { UserService } from './user.service';
import { UserRoles } from 'src/utils/enums/userRole.enum';

const good = { aud: 'cid', iss: 'https://accounts.google.com', email: 'a@gmail.com', email_verified: 'true', exp: String(Math.floor(Date.now() / 1000) + 3600), name: 'Ali' };
const fakeFetch = (body: any, ok = true): any => jest.fn().mockResolvedValue({ ok, json: async () => body });

describe('confirming a sensitive step with Google', () => {
  const nowS = () => String(Math.floor(Date.now() / 1000));
  const tok = (extra: any = {}) => ({ ...good, iat: nowS(), ...extra });
  const realFetch = global.fetch;
  const setup = (body: any, ok = true) => {
    process.env.GOOGLE_CLIENT_ID = 'cid';
    global.fetch = fakeFetch(body, ok) as any;
    const user: any = { id: 4, email: 'A@Gmail.com', fullName: 'a', password: 'unusable', role: UserRoles.STUDENT };
    const repo: any = { findOne: jest.fn(async () => user), save: jest.fn(async (x: any) => x), manager: { count: jest.fn(async () => 0) } };
    const svc = new UserService(repo, {} as any, {} as any, {} as any);
    svc.deleteUser = jest.fn(async () => ({ message: 'User Deleted Successfully' })) as any;
    return { svc, user, repo };
  };
  afterEach(() => { global.fetch = realFetch; });

  it('a fresh token for the same email deletes the account', async () => {
    const { svc } = setup(tok());
    await expect(svc.deleteOwnAccount(4, undefined, 'x')).resolves.toBeDefined();
    expect(svc.deleteUser).toHaveBeenCalled();
  });
  it('a token for another email is refused', async () => {
    const { svc } = setup(tok({ email: 'other@gmail.com' }));
    await expect(svc.deleteOwnAccount(4, undefined, 'x')).rejects.toThrow('not the one');
    expect(svc.deleteUser).not.toHaveBeenCalled();
  });
  it('an old token is refused', async () => {
    const { svc } = setup(tok({ iat: String(Math.floor(Date.now() / 1000) - 3600) }));
    await expect(svc.deleteOwnAccount(4, undefined, 'x')).rejects.toThrow('too old');
    expect(svc.deleteUser).not.toHaveBeenCalled();
  });
  it('a token without an issue time is refused', async () => {
    const { svc } = setup(tok({ iat: undefined }));
    await expect(svc.deleteOwnAccount(4, undefined, 'x')).rejects.toThrow('too old');
  });
  it('a fake token is refused', async () => {
    const { svc } = setup({}, false);
    await expect(svc.deleteOwnAccount(4, undefined, 'x')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(svc.deleteUser).not.toHaveBeenCalled();
  });
  it('a Google account can set a first password with a fresh token instead of a current one', async () => {
    const { svc, user } = setup(tok());
    await svc.updateUser(4, { password: 'newpass1', googleCredential: 'x' } as any, true);
    expect(user.password).not.toBe('unusable');
  });
  it('setting a password with a token for another email is refused', async () => {
    const { svc, user, repo } = setup(tok({ email: 'other@gmail.com' }));
    await expect(svc.updateUser(4, { password: 'newpass1', googleCredential: 'x' } as any, true)).rejects.toBeInstanceOf(BadRequestException);
    expect(repo.save).not.toHaveBeenCalled();
    expect(user.password).toBe('unusable');
  });
});
