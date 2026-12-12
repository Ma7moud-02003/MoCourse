import {
  CODE_LENGTH,
  MAX_FAILED_REDEMPTIONS_PER_HOUR,
  checkRedemption,
  codeState,
  countsAsFailedAttempt,
  isCodeShape,
  newCode,
  normalizeCode,
} from './code-rules';

const day = 24 * 60 * 60 * 1000;

describe('subscription code rules', () => {
  it('makes eight characters with no look-alike letters', () => {
    for (let i = 0; i < 200; i++) {
      const code = newCode();
      expect(code).toHaveLength(CODE_LENGTH);
      expect(code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
      expect(isCodeShape(code)).toBe(true);
    }
  });

  it('accepts what a student types in any shape', () => {
    expect(normalizeCode(' k7m2 pqx4 ')).toBe('K7M2PQX4');
    expect(normalizeCode('K7M2-PQX4')).toBe('K7M2PQX4');
    expect(isCodeShape('K7M2PQX4')).toBe(true);
    expect(isCodeShape('K7M2PQX')).toBe(false);
    expect(isCodeShape('K7M2PQX0')).toBe(false); // 0 is never in a code
  });

  it('reads the state of one code', () => {
    const now = new Date('2026-12-09T12:00:00Z');
    expect(codeState({ usedAt: null, revokedAt: null, expiresAt: null }, now)).toBe('available');
    expect(codeState({ usedAt: null, revokedAt: null, expiresAt: new Date(now.getTime() + day) }, now)).toBe('available');
    expect(codeState({ usedAt: null, revokedAt: null, expiresAt: new Date(now.getTime() - day) }, now)).toBe('expired');
    expect(codeState({ usedAt: null, revokedAt: now, expiresAt: null }, now)).toBe('revoked');
    // a used code stays used even after its date passes: the teacher still sees who used it
    expect(codeState({ usedAt: now, revokedAt: null, expiresAt: new Date(now.getTime() - day) }, now)).toBe('used');
  });

  const base = {
    userEmail: 'student@example.com',
    alreadyEnrolled: false,
    courseOpen: true,
    failedAttemptsLastHour: 0,
    now: new Date('2026-12-09T12:00:00Z'),
  };
  const fresh = { usedAt: null, revokedAt: null, expiresAt: null, studentEmail: null };

  it('lets an available code through', () => {
    expect(checkRedemption({ ...base, code: fresh }).ok).toBe(true);
  });

  it('says no for every way a code can be dead', () => {
    expect((checkRedemption({ ...base, code: null }) as any).reason).toBe('unknown');
    expect((checkRedemption({ ...base, code: { ...fresh, usedAt: new Date() } }) as any).reason).toBe('used');
    expect((checkRedemption({ ...base, code: { ...fresh, revokedAt: new Date() } }) as any).reason).toBe('revoked');
    expect((checkRedemption({ ...base, code: { ...fresh, expiresAt: new Date(0) } }) as any).reason).toBe('expired');
    expect((checkRedemption({ ...base, code: fresh, alreadyEnrolled: true }) as any).reason).toBe('already-enrolled');
    expect((checkRedemption({ ...base, code: fresh, courseOpen: false }) as any).reason).toBe('course-closed');
  });

  it('a code tied to one email works only for that email', () => {
    const bound = { ...fresh, studentEmail: 'Other@Example.com' };
    expect((checkRedemption({ ...base, code: bound }) as any).reason).toBe('bound-to-other');
    expect(checkRedemption({ ...base, userEmail: 'other@example.com', code: bound }).ok).toBe(true);
  });

  it('names the section when the code opens a section he already has', () => {
    const outcome = checkRedemption({ ...base, code: fresh, alreadyEnrolled: true, scope: 'section' }) as any;
    expect(outcome.reason).toBe('already-enrolled');
    expect(outcome.message).toContain('الوحدة');
  });

  it('closes the door after five wrong codes in an hour', () => {
    const outcome = checkRedemption({
      ...base,
      code: fresh,
      failedAttemptsLastHour: MAX_FAILED_REDEMPTIONS_PER_HOUR,
    });
    expect(outcome.ok).toBe(false);
    expect((outcome as any).reason).toBe('too-many-attempts');
    expect((outcome as any).status).toBe(429);
  });

  it('only a code that does not exist burns one of the student\'s tries', () => {
    expect(countsAsFailedAttempt({ ok: false, reason: 'unknown', message: '', status: 400 })).toBe(true);
    expect(countsAsFailedAttempt({ ok: false, reason: 'used', message: '', status: 400 })).toBe(false);
    expect(countsAsFailedAttempt({ ok: true })).toBe(false);
  });
});
