import { Injectable, Logger } from '@nestjs/common';
import * as net from 'net';
import * as tls from 'tls';

export interface SmtpSettings {
  host: string;
  port: number;
  user: string;
  pass: string;
  from: string;
  // true = TLS from the first byte (port 465). false = plain connection upgraded with STARTTLS (port 587).
  secure: boolean;
  // only for tests against a local fake server
  rejectUnauthorized?: boolean;
  // tests only: false = talk plain text to a local fake server
  starttls?: boolean;
}

/** Reads SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM. Returns null when not all of them are set. */
export function smtpSettingsFromEnv(env: NodeJS.ProcessEnv = process.env): SmtpSettings | null {
  const host = env.SMTP_HOST?.trim();
  const user = env.SMTP_USER?.trim();
  // Google shows App passwords in groups with spaces; the spaces are not part of the password
  const pass = env.SMTP_PASS?.replace(/\s+/g, '');
  if (!host || !user || !pass) return null;
  const port = Number(env.SMTP_PORT) || 465;
  return { host, port, user, pass, from: env.SMTP_FROM?.trim() || user, secure: port === 465 };
}

const clean = (v: string) => v.replace(/[\r\n]+/g, ' ').trim();
const b64 = (v: string) => Buffer.from(v, 'utf8').toString('base64');

/** Builds the message text. Subject and body are base64 UTF-8 so Arabic works and nothing can inject headers. */
export function buildMessage(from: string, to: string, subject: string, text: string): string {
  const body = b64(text).replace(/(.{76})/g, '$1\r\n');
  return [
    `From: ${clean(from)}`,
    `To: ${clean(to)}`,
    `Subject: =?UTF-8?B?${b64(subject)}?=`,
    `Date: ${new Date().toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    body,
  ].join('\r\n');
}

/** Minimal SMTP client (AUTH LOGIN over TLS). No extra npm package needed. */
export async function sendSmtp(s: SmtpSettings, to: string, subject: string, text: string): Promise<void> {
  const fromAddr = (s.from.match(/<([^>]+)>/)?.[1] ?? s.from).trim();
  if (/[\r\n<>]/.test(to) || /[\r\n]/.test(fromAddr)) throw new Error('Invalid address');
  let socket: net.Socket | tls.TLSSocket = await new Promise((resolve, reject) => {
    const opts = { host: s.host, port: s.port, servername: s.host, rejectUnauthorized: s.rejectUnauthorized !== false };
    const sock: net.Socket = s.secure ? tls.connect(opts, () => resolve(sock)) : net.connect(opts, () => resolve(sock));
    sock.once('error', reject);
    sock.setTimeout(15000, () => sock.destroy(new Error('SMTP timeout')));
  });
  let buffer = '';
  let waiter: ((line: string) => void) | null = null;
  let failure: Error | null = null;
  const attach = (sock: net.Socket) => {
    sock.on('data', (d) => {
      buffer += d.toString('utf8');
      pump();
    });
    sock.on('error', (e) => {
      failure = e;
      waiter?.('');
    });
    sock.on('close', () => {
      failure = failure ?? new Error('SMTP connection closed');
      waiter?.('');
    });
  };
  // a full reply ends with a line like "250 text" (code, then a space)
  const pump = () => {
    if (!waiter) return;
    const lines = buffer.split('\r\n');
    for (let i = 0; i < lines.length - 1; i++) {
      if (/^\d{3} /.test(lines[i])) {
        const reply = lines.slice(0, i + 1).join('\n');
        buffer = lines.slice(i + 1).join('\r\n');
        const w = waiter;
        waiter = null;
        w(reply);
        return;
      }
    }
  };
  const reply = (): Promise<string> =>
    new Promise((resolve, reject) => {
      if (failure) return reject(failure);
      waiter = (r) => (failure && !r ? reject(failure) : resolve(r));
      pump();
    });
  const expect = async (codes: string[]) => {
    const r = await reply();
    // the server's own words are what tell a wrong password (535 ...) from a blocked sender or a
    // full mailbox, so they go into the error, one line, never the credentials
    if (!codes.includes(r.slice(0, 3))) throw new Error(`SMTP error ${r.split('\n')[0].slice(0, 200)}`);
    return r;
  };
  const send = (line: string) => socket.write(line + '\r\n');
  attach(socket);
  try {
    await expect(['220']);
    send('EHLO mocourse');
    await expect(['250']);
    if (!s.secure && s.starttls !== false) {
      send('STARTTLS');
      await expect(['220']);
      const upgraded = tls.connect({ socket, servername: s.host, rejectUnauthorized: s.rejectUnauthorized !== false });
      socket.removeAllListeners('data');
      socket = upgraded;
      buffer = '';
      attach(upgraded);
      send('EHLO mocourse');
      await expect(['250']);
    }
    send('AUTH LOGIN');
    await expect(['334']);
    send(b64(s.user));
    await expect(['334']);
    send(b64(s.pass));
    await expect(['235']);
    send(`MAIL FROM:<${fromAddr}>`);
    await expect(['250']);
    send(`RCPT TO:<${to}>`);
    await expect(['250', '251']);
    send('DATA');
    await expect(['354']);
    send(buildMessage(s.from, to, subject, text).replace(/^\./gm, '..') + '\r\n.');
    await expect(['250']);
    send('QUIT');
  } finally {
    socket.destroy();
  }
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  /** Mail is on only when the SMTP_* variables are set. */
  isConfigured(): boolean {
    return smtpSettingsFromEnv() !== null;
  }

  async send(to: string, subject: string, text: string): Promise<void> {
    const settings = smtpSettingsFromEnv();
    if (!settings) throw new Error('Mail is not configured');
    try {
      await sendSmtp(settings, to, subject, text);
    } catch (e: any) {
      this.logger.error(`Sending mail failed: ${e?.message}`);
      throw e;
    }
  }
}
