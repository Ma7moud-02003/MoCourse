/**
 * Wrong passwords, counted for one account at a time.
 *
 * The limiter in main.ts caps how often one address may call the auth endpoints, but it counts every
 * request the same way: it cannot tell a student who mistyped his password from someone guessing a
 * teacher's. This counts only failed logins, per identifier, so guessing one account is stopped whatever
 * address the guesses come from. A correct password proves the owner and starts the count over.
 *
 * Kept in memory like the IP limiter: right for one server instance, and a deploy starts from zero.
 */
import { normalizePhone } from './contact';

/** Wrong passwords allowed for one account inside one window, then the account waits for the window to end. */
export const LOGIN_FAILURE_LIMIT = 10;
export const LOGIN_FAILURE_WINDOW_MS = 15 * 60 * 1000;
/** Above this many tracked accounts, expired entries are dropped so made-up numbers cannot grow the table forever. */
const MAX_TRACKED = 5000;

type Entry = { count: number; resetAt: number };

export class LoginThrottle {
  private readonly failures = new Map<string, Entry>();

  constructor(
    private readonly maxFailures = LOGIN_FAILURE_LIMIT,
    private readonly windowMs = LOGIN_FAILURE_WINDOW_MS,
  ) {}

  /** Seconds left before this account may try again; 0 while it still may. */
  retryAfterSeconds(identifier: string): number {
    const key = this.key(identifier);
    if (!key) return 0;
    const entry = this.failures.get(key);
    if (!entry) return 0;
    const leftMs = entry.resetAt - Date.now();
    if (leftMs <= 0) {
      this.failures.delete(key);
      return 0;
    }
    return entry.count >= this.maxFailures ? Math.ceil(leftMs / 1000) : 0;
  }

  recordFailure(identifier: string): void {
    const key = this.key(identifier);
    if (!key) return;
    const now = Date.now();
    if (this.failures.size >= MAX_TRACKED) this.dropExpired(now);
    const entry = this.failures.get(key);
    if (entry && entry.resetAt > now) {
      entry.count += 1;
      return;
    }
    // a full table with no room left: one more made-up number is not worth growing it for
    if (this.failures.size >= MAX_TRACKED) return;
    this.failures.set(key, { count: 1, resetAt: now + this.windowMs });
  }

  /** The right password proves the owner: the count starts over. */
  clear(identifier: string): void {
    const key = this.key(identifier);
    if (key) this.failures.delete(key);
  }

  private dropExpired(now: number): void {
    for (const [key, entry] of this.failures) if (entry.resetAt <= now) this.failures.delete(key);
  }

  /** "0101 234 5678", "+201012345678" and "User@Mail.com" each land in one bucket per account. */
  private key(identifier: string): string {
    const raw = String(identifier ?? '').trim();
    if (!raw) return '';
    if (raw.includes('@')) return raw.toLowerCase();
    return normalizePhone(raw) ?? raw;
  }
}
