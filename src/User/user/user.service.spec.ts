import { UserService } from './user.service';
import { UserRoles } from 'src/utils/enums/userRole.enum';

function setup() {
  const repo: any = {
    findOne: jest.fn().mockResolvedValue(null),
    create: jest.fn((x) => ({ id: 1, ...x })),
    save: jest.fn(async (x) => x),
  };
  const jwt: any = { signAsync: jest.fn().mockResolvedValue('token') };
  return { svc: new UserService(repo, jwt, {} as any, {} as any), repo };
}
const dto = (role?: any): any => ({
  firstName: 'A', secondName: 'B', thirdName: 'C', fourthName: 'D',
  phone: '01012345678', guardianPhone: '01098765432', password: 'secret123', role,
});

describe('public register role', () => {
  it('never creates an admin from the request body', async () => {
    const { svc, repo } = setup();
    await svc.register(dto(UserRoles.ADMIN));
    expect(repo.create.mock.calls[0][0].role).toBe(UserRoles.STUDENT);
  });
  it('ignores unknown roles and a missing role (student)', async () => {
    for (const r of ['superuser', undefined, null]) {
      const { svc, repo } = setup();
      await svc.register(dto(r));
      expect(repo.create.mock.calls[0][0].role).toBe(UserRoles.STUDENT);
    }
  });
  it('a teacher role in the body is ignored: teachers are opened by the admin', async () => {
    const a = setup();
    await a.svc.register(dto(UserRoles.INSTRACTOR));
    expect(a.repo.create.mock.calls[0][0].role).toBe(UserRoles.STUDENT);
    const b = setup();
    await b.svc.register(dto(UserRoles.STUDENT));
    expect(b.repo.create.mock.calls[0][0].role).toBe(UserRoles.STUDENT);
  });
});

import { ConflictException, NotFoundException } from '@nestjs/common';
describe('deleteUser guard', () => {
  function withManager(user: any, attempts: number) {
    const m: any = {
      findOne: jest.fn(async () => user),
      count: jest.fn(async () => attempts),
      find: jest.fn(async () => []),
      update: jest.fn(async () => ({ affected: 1 })),
      delete: jest.fn(async () => ({ affected: 1 })),
    };
    const repo: any = { manager: { transaction: async (fn: any) => fn(m) } };
    return { svc: new UserService(repo, {} as any, {} as any, {} as any), m };
  }
  it('locks the user row, then refuses when the account has attempts, deleting nothing', async () => {
    const { svc, m } = withManager({ id: 4 }, 2);
    await expect(svc.deleteUser(4)).rejects.toBeInstanceOf(ConflictException);
    expect(m.findOne.mock.calls[0][1].lock).toEqual({ mode: 'pessimistic_write' });
    expect(m.delete).not.toHaveBeenCalled();
  });
  it('deletes an account with no attempts', async () => {
    const { svc, m } = withManager({ id: 4 }, 0);
    await expect(svc.deleteUser(4)).resolves.toEqual({ message: 'User Deleted Successfully' });
    expect(m.delete).toHaveBeenCalled();
  });
  it('unknown user -> 404', async () => {
    const { svc } = withManager(null, 0);
    await expect(svc.deleteUser(4)).rejects.toBeInstanceOf(NotFoundException);
  });
});

import * as bcrypt from 'bcryptjs';
import { BadRequestException, HttpException } from '@nestjs/common';
describe('login rate limit', () => {
  const PHONE = '01012345678';
  // a real hash, so the correct-password path is exercised the way it runs in production
  const HASH = bcrypt.hashSync('secret123', 4);
  const student = { id: 7, role: UserRoles.STUDENT, phone: '+201012345678', password: HASH, suspended: false, isVerified: true };
  function setupLogin() {
    const repo: any = { findOne: jest.fn().mockResolvedValue(student) };
    const jwt: any = { signAsync: jest.fn().mockResolvedValue('token') };
    return { svc: new UserService(repo, jwt, {} as any, {} as any), repo };
  }

  it('holds the account after ten wrong passwords, with a clear 429 and no further database work', async () => {
    const { svc, repo } = setupLogin();
    for (let i = 0; i < 10; i++) {
      await expect(svc.login({ identifier: PHONE, password: 'wrong-password' } as any)).rejects.toBeInstanceOf(BadRequestException);
    }
    const blocked = await svc.login({ identifier: PHONE, password: 'secret123' } as any).catch((e) => e);
    expect(blocked).toBeInstanceOf(HttpException);
    expect(blocked.getStatus()).toBe(429);
    expect(blocked.getResponse()).toMatchObject({ code: 'LOGIN_RATE_LIMITED' });
    expect((blocked.getResponse() as any).retryAfterSeconds).toBeGreaterThan(0);
    expect(repo.findOne).toHaveBeenCalledTimes(10);
  });

  it('a correct password clears the earlier wrong ones', async () => {
    const { svc } = setupLogin();
    for (let i = 0; i < 5; i++) {
      await expect(svc.login({ identifier: PHONE, password: 'wrong-password' } as any)).rejects.toBeInstanceOf(BadRequestException);
    }
    await expect(svc.login({ identifier: PHONE, password: 'secret123' } as any)).resolves.toMatchObject({ token: 'token' });
    for (let i = 0; i < 5; i++) {
      await expect(svc.login({ identifier: PHONE, password: 'wrong-password' } as any)).rejects.toBeInstanceOf(BadRequestException);
    }
    expect((svc as any).loginThrottle.retryAfterSeconds(PHONE)).toBe(0);
  });

  it('holds an unknown number the same way, so guessing learns nothing about which accounts exist', async () => {
    const repo: any = { findOne: jest.fn().mockResolvedValue(null) };
    const svc = new UserService(repo, { signAsync: jest.fn() } as any, {} as any, {} as any);
    for (let i = 0; i < 10; i++) {
      await expect(svc.login({ identifier: '01000000009', password: 'wrong-password' } as any)).rejects.toBeInstanceOf(BadRequestException);
    }
    await expect(svc.login({ identifier: '01000000009', password: 'wrong-password' } as any)).rejects.toMatchObject({ status: 429 });
  });
});
