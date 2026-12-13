import * as bcrypt from 'bcryptjs';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { UserService } from './user.service';
import { UserRoles } from 'src/utils/enums/userRole.enum';

function setup(initial: any[] = []) {
  const rows: any[] = [...initial];
  const repo: any = {
    rows,
    findOne: jest.fn(async ({ where }: any) => {
      if (where.id !== undefined) return rows.find((r) => r.id === where.id) ?? null;
      if (where.phone !== undefined) return rows.find((r) => r.phone === where.phone) ?? null;
      if (where.passwordResetHash !== undefined) return rows.find((r) => r.passwordResetHash === where.passwordResetHash) ?? null;
      const raw = where.email;
      const wanted = String(raw?._value ?? raw).replace(/\\/g, '').toLowerCase();
      return rows.find((r) => String(r.email ?? '').toLowerCase() === wanted) ?? null;
    }),
    create: jest.fn((x) => ({ id: rows.length + 1, ...x })),
    save: jest.fn(async (x) => {
      if (!rows.includes(x)) rows.push(x);
      return x;
    }),
  };
  const jwt: any = { signAsync: jest.fn().mockResolvedValue('token') };
  const svc = new UserService(repo, jwt, {} as any, {} as any, { isConfigured: () => false, send: jest.fn() } as any);
  return { svc, repo };
}

describe('an admin opens a teacher account', () => {
  it('creates an instructor that nobody can sign into yet, and hands back a one-use link', async () => {
    const { svc, repo } = setup();
    const res: any = await svc.createTeacherAccount({ fullName: 'سيد إبراهيم محمد', phone: '01122334455' } as any);
    const row = repo.rows[0];
    expect(row.role).toBe(UserRoles.INSTRACTOR);
    expect(row.phone).toBe('+201122334455');
    expect(row.isVerified).toBe(true);
    expect(res.setupUrl).toMatch(/\/reset-password\?token=[a-f0-9]{64}$/);
    expect(row.passwordResetHash).toMatch(/^[a-f0-9]{64}$/);
    expect(row.passwordResetExpiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * 24 * 60 * 60 * 1000);
    // the password stored is random and unknown: signing in fails until the link is used
    await expect(svc.login({ identifier: '01122334455', password: 'anything' } as any)).rejects.toBeTruthy();
  });

  it('the link sets the password, then the teacher signs in with email + password', async () => {
    const { svc, repo } = setup();
    const created: any = await svc.createTeacherAccount({ fullName: 'سيد إبراهيم محمد', phone: '01122334455', email: 'teacher@example.com' } as any);
    const token = /token=([a-f0-9]{64})/.exec(created.setupUrl)![1];
    await svc.resetPassword(token, 'new-pass-123');
    expect(repo.rows[0].passwordResetHash).toBeNull();
    await expect(svc.login({ identifier: 'teacher@example.com', password: 'new-pass-123' } as any)).resolves.toMatchObject({ token: 'token' });
    // the link is one-use
    await expect(svc.resetPassword(token, 'another-pass')).rejects.toBeTruthy();
  });

  it('a taken number is refused with a clear message', async () => {
    const { svc } = setup([{ id: 2, phone: '+201122334455' }]);
    await expect(svc.createTeacherAccount({ fullName: 'سيد إبراهيم محمد', phone: '01122334455' } as any)).rejects.toBeInstanceOf(ConflictException);
  });

  it('a fresh link is refused for an account that is not a teacher', async () => {
    const { svc } = setup([{ id: 5, role: UserRoles.STUDENT, phone: '+201000000001' }]);
    await expect(svc.teacherSetupLink(5)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('the stored password of a new teacher is a real hash, never the setup token', async () => {
    const { svc, repo } = setup();
    await svc.createTeacherAccount({ fullName: 'سيد إبراهيم محمد', phone: '01122334455' } as any);
    expect(repo.rows[0].password).toMatch(/^\$2[aby]\$/);
    expect(bcrypt.compareSync('', repo.rows[0].password)).toBe(false);
  });
});
