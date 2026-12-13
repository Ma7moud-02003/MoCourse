import * as bcrypt from 'bcryptjs';
import { BadRequestException, ConflictException } from '@nestjs/common';
import { UserService } from './user.service';
import { UserRoles } from 'src/utils/enums/userRole.enum';

function setup(initial: any[] = [], mailOn = false) {
  const rows: any[] = [...initial];
  const repo: any = {
    rows,
    findOne: jest.fn(async ({ where }: any) => {
      if (where.id !== undefined) return rows.find((r) => r.id === where.id) ?? null;
      if (where.phone !== undefined) return rows.find((r) => r.phone === where.phone) ?? null;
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
  const sent: any[] = [];
  const mail: any = {
    isConfigured: () => mailOn,
    send: jest.fn(async (to: string, subject: string, text: string) => { sent.push({ to, subject, text }); }),
  };
  const jwt: any = { signAsync: jest.fn().mockResolvedValue('token') };
  return { svc: new UserService(repo, jwt, {} as any, {} as any, mail), repo, mail, sent };
}

const form = (extra: any = {}) => ({
  firstName: 'محمد', secondName: 'أحمد', thirdName: 'علي', fourthName: 'حسن',
  phone: '01012345678', guardianPhone: '01098765432', password: 'secret123',
  ...extra,
} as any);

describe('student sign-up with the phone', () => {
  it('creates a verified student with one full name, the two numbers, and signs him in', async () => {
    const { svc, repo, mail } = setup();
    const res: any = await svc.register(form());
    expect(res.token).toBe('token');
    const row = repo.rows[0];
    expect(row.fullName).toBe('محمد أحمد علي حسن');
    expect(row.phone).toBe('+201012345678');
    expect(row.guardianWhatsapp).toBe('+201098765432');
    expect(row.email).toBeNull();
    expect(row.role).toBe(UserRoles.STUDENT);
    expect(row.isVerified).toBe(true);
    // no code, no waiting, no email
    expect(mail.send).not.toHaveBeenCalled();
  });

  it('public sign-up can never make a teacher or an admin', async () => {
    for (const role of [UserRoles.INSTRACTOR, UserRoles.ADMIN, 'superuser']) {
      const { svc, repo } = setup();
      await svc.register(form({ role }));
      expect(repo.rows[0].role).toBe(UserRoles.STUDENT);
    }
  });

  it('a taken phone number gets a clear Arabic error and creates nothing', async () => {
    const { svc, repo } = setup([{ id: 3, phone: '+201012345678', role: UserRoles.STUDENT }]);
    await expect(svc.register(form())).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.register(form())).rejects.toThrow(/مسجل قبل كده/);
    expect(repo.rows).toHaveLength(1);
  });

  it('the same number written another way still counts as taken', async () => {
    const { svc } = setup([{ id: 3, phone: '+201012345678' }]);
    await expect(svc.register(form({ phone: '201012345678' }))).rejects.toBeInstanceOf(ConflictException);
    await expect(svc.register(form({ phone: '0101 234 5678' }))).rejects.toBeInstanceOf(ConflictException);
  });

  it('the guardian number is required', async () => {
    const { svc } = setup();
    await expect(svc.register(form({ guardianPhone: '' }))).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.register(form({ guardianPhone: 'abc' }))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('the phone must be a real number', async () => {
    const { svc } = setup();
    await expect(svc.register(form({ phone: '123' }))).rejects.toBeInstanceOf(BadRequestException);
  });

  it('an email is optional, and a taken one is refused', async () => {
    const a = setup();
    await a.svc.register(form({ email: 'student@example.com' }));
    expect(a.repo.rows[0].email).toBe('student@example.com');
    const b = setup([{ id: 4, email: 'student@example.com', phone: '+201000000000' }]);
    await expect(b.svc.register(form({ email: 'Student@Example.com' }))).rejects.toBeInstanceOf(ConflictException);
  });
});

describe('login with the phone and the password', () => {
  const student = () => ({
    id: 7,
    fullName: 'محمد أحمد علي حسن',
    phone: '+201012345678',
    email: null,
    password: bcrypt.hashSync('secret123', 4),
    role: UserRoles.STUDENT,
    isVerified: true,
    suspended: false,
  });

  it('signs in with the number typed the usual way', async () => {
    const { svc } = setup([student()]);
    await expect(svc.login({ identifier: '01012345678', password: 'secret123' } as any)).resolves.toMatchObject({ token: 'token' });
    await expect(svc.login({ identifier: '+20 101 234 5678', password: 'secret123' } as any)).resolves.toMatchObject({ token: 'token' });
  });

  it('an older account still signs in with its email', async () => {
    const { svc } = setup([{ ...student(), email: 'teacher@example.com', role: UserRoles.INSTRACTOR }]);
    await expect(svc.login({ identifier: 'Teacher@Example.com', password: 'secret123' } as any)).resolves.toMatchObject({ token: 'token' });
  });

  it('a teacher and an admin sign in with either the email or the number, while a student only uses the number', async () => {
    const student = { id: 8, phone: '+201012345679', email: 'student@example.com', password: bcrypt.hashSync('secret123', 4), role: UserRoles.STUDENT, isVerified: true, suspended: false };
    const teacher = { id: 9, phone: '+201012345680', email: 'teacher@example.com', password: bcrypt.hashSync('secret123', 4), role: UserRoles.INSTRACTOR, isVerified: true, suspended: false };
    const admin = { id: 10, phone: '+201012345681', email: 'admin@example.com', password: bcrypt.hashSync('secret123', 4), role: UserRoles.ADMIN, isVerified: true, suspended: false };
    const { svc } = setup([student, teacher, admin]);
    await expect(svc.login({ identifier: 'student@example.com', password: 'secret123' } as any)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.login({ identifier: '01012345679', password: 'secret123' } as any)).resolves.toMatchObject({ token: 'token' });
    // a teacher may use his number as well as his email, with the same password
    await expect(svc.login({ identifier: '01012345680', password: 'secret123' } as any)).resolves.toMatchObject({ token: 'token' });
    await expect(svc.login({ identifier: 'TEACHER@example.com', password: 'secret123' } as any)).resolves.toMatchObject({ token: 'token' });
    // an admin too
    await expect(svc.login({ identifier: '01012345681', password: 'secret123' } as any)).resolves.toMatchObject({ token: 'token' });
    await expect(svc.login({ identifier: 'ADMIN@example.com', password: 'secret123' } as any)).resolves.toMatchObject({ token: 'token' });
  });

  it('a teacher signing in with the number still needs the right password', async () => {
    const teacher = { id: 9, phone: '+201012345680', email: 'teacher@example.com', password: bcrypt.hashSync('secret123', 4), role: UserRoles.INSTRACTOR, isVerified: true, suspended: false };
    const { svc } = setup([teacher]);
    await expect(svc.login({ identifier: '01012345680', password: 'wrong-pass' } as any)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.login({ identifier: '01012345680', password: 'secret123' } as any)).resolves.toMatchObject({ token: 'token' });
  });

  it('a wrong password and an unknown number get the same answer', async () => {
    const { svc } = setup([student()]);
    await expect(svc.login({ identifier: '01012345678', password: 'wrong-pass' } as any)).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.login({ identifier: '01000000000', password: 'secret123' } as any)).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('forgotten password', () => {
  const student = (extra: any = {}) => ({
    id: 7, phone: '+201012345678', email: null, role: UserRoles.STUDENT,
    isVerified: true, suspended: false, password: 'x',
    passwordResetHash: null, passwordResetExpiresAt: null, passwordResetSentAt: null, ...extra,
  });

  it('sends the link when the student gave an email', async () => {
    const { svc, sent } = setup([student({ email: 's@example.com' })], true);
    const res: any = await svc.forgotPassword('01012345678');
    expect(res.message).toMatch(/reset link/);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('s@example.com');
  });

  it('a student with no email is told the same thing and nothing is sent', async () => {
    const { svc, sent } = setup([student()], true);
    const res: any = await svc.forgotPassword('01012345678');
    expect(res.message).toMatch(/reset link/);
    expect(sent).toHaveLength(0);
  });

  it('an unknown number gets the same answer', async () => {
    const { svc } = setup([], true);
    await expect(svc.forgotPassword('01000000000')).resolves.toMatchObject({ message: expect.any(String) });
  });
});

describe('the admin gives a student a new password', () => {
  it('returns a password once, and that password signs in', async () => {
    const row: any = {
      id: 7, phone: '+201012345678', email: null, role: UserRoles.STUDENT,
      isVerified: false, suspended: false, password: 'old-hash',
      passwordResetHash: 'stale', passwordResetExpiresAt: new Date(), passwordResetSentAt: new Date(),
    };
    const { svc, repo } = setup([row]);
    const res: any = await svc.resetPasswordByAdmin(7);
    expect(res.password).toMatch(/^[A-Za-z0-9]{10}$/);
    expect(repo.rows[0].password).not.toBe(res.password);
    expect(repo.rows[0].passwordResetHash).toBeNull();
    // an account the admin reset is usable at once, even without a confirmed email
    expect(repo.rows[0].isVerified).toBe(true);
    await expect(svc.login({ identifier: '01012345678', password: res.password } as any)).resolves.toMatchObject({ token: 'token' });
  });
});
