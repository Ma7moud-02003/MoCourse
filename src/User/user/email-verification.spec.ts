import * as net from 'net';
import * as bcrypt from 'bcryptjs';
import { BadRequestException, ForbiddenException, HttpException } from '@nestjs/common';
import { UserService } from './user.service';
import { codeMatches, hashCode, newCode } from './email-code';
import { buildMessage, sendSmtp, smtpSettingsFromEnv } from 'src/common/mail.service';

function makeRepo(initial: any[] = []) {
  const rows: any[] = [...initial];
  const repo: any = {
    rows,
    findOne: jest.fn(async ({ where }: any) => {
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
    delete: jest.fn(async ({ id }: any) => {
      const i = rows.findIndex((r) => r.id === id);
      if (i >= 0) rows.splice(i, 1);
    }),
  };
  return repo;
}
function setup(opts: { mail?: boolean; sendFails?: boolean; users?: any[] } = {}) {
  const repo = makeRepo(opts.users);
  const sent: { to: string; text: string }[] = [];
  const mail: any = {
    isConfigured: () => opts.mail !== false,
    send: jest.fn(async (to: string, _s: string, text: string) => {
      if (opts.sendFails) throw new Error('smtp down');
      sent.push({ to, text });
    }),
  };
  const jwt: any = { signAsync: jest.fn().mockResolvedValue('token') };
  return { svc: new UserService(repo, jwt, {} as any, {} as any, mail), repo, sent, mail };
}
// an account made before the phone sign-up: email + password, never confirmed
const legacy = (extra: any = {}) => ({
  id: 9,
  email: 'a@a.com',
  password: bcrypt.hashSync('secret123', 4),
  isVerified: false,
  suspended: false,
  emailCodeHash: null,
  emailCodeExpiresAt: null,
  emailCodeAttempts: 0,
  emailCodeSentAt: null,
  ...extra,
});
const lastCode = (sent: any[]) => /: (\d{6})/.exec(sent[sent.length - 1].text)![1];

describe('email code helpers', () => {
  it('makes 6 digits and matches only the right one', () => {
    const c = newCode();
    expect(c).toMatch(/^\d{6}$/);
    expect(codeMatches(c, hashCode(c))).toBe(true);
    expect(codeMatches('000000' === c ? '111111' : '000000', hashCode(c))).toBe(false);
  });
});

describe('public sign-up never sends a code', () => {
  it('the student is signed in right away, with no email and no waiting', async () => {
    const { svc, repo, mail } = setup();
    const res: any = await svc.register({
      firstName: 'محمد', secondName: 'أحمد', thirdName: 'علي', fourthName: 'حسن',
      phone: '01012345678', guardianPhone: '01098765432', password: 'secret123',
    } as any);
    expect(res.token).toBe('token');
    expect(res.requiresVerification).toBeUndefined();
    expect(repo.rows[0].isVerified).toBe(true);
    expect(mail.send).not.toHaveBeenCalled();
  });
});

describe('an older account still confirms its email', () => {
  it('right code verifies and returns a token; code cannot be reused', async () => {
    const { svc, repo, sent } = setup({ users: [legacy()] });
    await svc.resendCode('a@a.com');
    const code = lastCode(sent);
    const res: any = await svc.verifyEmail('a@a.com', code);
    expect(res.token).toBe('token');
    expect(repo.rows[0].isVerified).toBe(true);
    expect(repo.rows[0].emailCodeHash).toBeNull();
    await expect(svc.verifyEmail('a@a.com', code)).rejects.toThrow(BadRequestException);
  });
  it('wrong code is rejected; after 5 tries even the right code fails', async () => {
    const { svc, repo, sent } = setup({ users: [legacy()] });
    await svc.resendCode('a@a.com');
    const right = lastCode(sent);
    const wrong = right === '123456' ? '654321' : '123456';
    for (let i = 0; i < 5; i++) await expect(svc.verifyEmail('a@a.com', wrong)).rejects.toThrow(BadRequestException);
    await expect(svc.verifyEmail('a@a.com', right)).rejects.toThrow(BadRequestException);
    expect(repo.rows[0].isVerified).toBe(false);
  });
  it('expired code is rejected', async () => {
    const { svc, repo, sent } = setup({ users: [legacy()] });
    await svc.resendCode('a@a.com');
    repo.rows[0].emailCodeExpiresAt = new Date(Date.now() - 1000);
    await expect(svc.verifyEmail('a@a.com', lastCode(sent))).rejects.toThrow(BadRequestException);
  });
  it('unknown email gets the same error as a wrong code', async () => {
    const { svc } = setup();
    await expect(svc.verifyEmail('nobody@a.com', '123456')).rejects.toThrow('Invalid or expired code');
  });
  it('login is refused until confirmed (403 EMAIL_NOT_VERIFIED), works after', async () => {
    const { svc, sent } = setup({ users: [legacy()] });
    await expect(svc.login({ identifier: 'a@a.com', password: 'secret123' })).rejects.toThrow(ForbiddenException);
    await svc.resendCode('a@a.com');
    await svc.verifyEmail('a@a.com', lastCode(sent));
    await expect(svc.login({ identifier: 'a@a.com', password: 'secret123' })).resolves.toMatchObject({ token: 'token' });
  });
  it('wrong password on an unconfirmed account does not reveal its state', async () => {
    const { svc } = setup({ users: [legacy()] });
    await expect(svc.login({ identifier: 'a@a.com', password: 'bad-password' })).rejects.toThrow(BadRequestException);
  });
});

describe('resend', () => {
  it('has a 60 second cooldown and gives the same answer for unknown emails', async () => {
    const { svc, sent } = setup({ users: [legacy()] });
    await svc.resendCode('a@a.com');
    await expect(svc.resendCode('a@a.com')).rejects.toThrow(HttpException);
    expect(sent).toHaveLength(1);
    await expect(svc.resendCode('nobody@a.com')).resolves.toMatchObject({ message: expect.any(String) });
  });
  it('sends a new code after the cooldown', async () => {
    const { svc, repo, sent } = setup({ users: [legacy()] });
    await svc.resendCode('a@a.com');
    repo.rows[0].emailCodeSentAt = new Date(Date.now() - 61000);
    await svc.resendCode('a@a.com');
    expect(sent).toHaveLength(2);
  });
});

describe('smtp client', () => {
  it('settings ignore spaces in the app password', () => {
    expect(smtpSettingsFromEnv({ SMTP_HOST: 'h', SMTP_USER: 'u', SMTP_PASS: 'abcd efgh ijkl mnop' } as any)?.pass).toBe('abcdefghijklmnop');
  });
  it('settings need host, user and pass', () => {
    expect(smtpSettingsFromEnv({} as any)).toBeNull();
    expect(smtpSettingsFromEnv({ SMTP_HOST: 'h', SMTP_USER: 'u', SMTP_PASS: 'p' } as any)).toMatchObject({ port: 465, from: 'u' });
  });
  it('message hides subject and body in base64 (no header injection, Arabic safe)', () => {
    const m = buildMessage('a@b.com', 'x@y.com', 'كود', 'مرحبا\r\nBcc: evil@x.com');
    expect(m).not.toContain('Bcc: evil');
    expect(m).toContain('Content-Transfer-Encoding: base64');
  });
  it('talks SMTP with login to a local server and delivers the message', async () => {
    const got: string[] = [];
    const server = net.createServer((s) => {
      s.write('220 hi\r\n');
      let data = false;
      let authStep = 0;
      let buf = '';
      s.on('data', (d) => {
        buf += d.toString();
        let i;
        while ((i = buf.indexOf('\r\n')) >= 0) {
          const line = buf.slice(0, i);
          buf = buf.slice(i + 2);
          if (data) {
            if (line === '.') { data = false; s.write('250 ok\r\n'); } else got.push(line);
            continue;
          }
          got.push(line);
          if (line.startsWith('EHLO')) s.write('250 hello\r\n');
          else if (line === 'AUTH LOGIN') { authStep = 1; s.write('334 VXNlcm5hbWU6\r\n'); }
          else if (authStep === 1) { authStep = 2; s.write('334 UGFzc3dvcmQ6\r\n'); }
          else if (authStep === 2) { authStep = 3; s.write('235 ok\r\n'); }
          else if (line.startsWith('MAIL FROM') || line.startsWith('RCPT TO')) s.write('250 ok\r\n');
          else if (line === 'DATA') { data = true; s.write('354 go\r\n'); }
          else if (line === 'QUIT') s.end('221 bye\r\n');
        }
      });
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as net.AddressInfo).port;
    await sendSmtp({ host: '127.0.0.1', port, user: 'u@x.com', pass: 'pw', from: 'MoCourse <u@x.com>', secure: false, starttls: false } as any, 'to@x.com', 'S', 'body 123456');
    server.close();
    expect(got).toContain('MAIL FROM:<u@x.com>');
    expect(got).toContain('RCPT TO:<to@x.com>');
    expect(got.join('\n')).toContain('Content-Transfer-Encoding: base64');
  });
});
