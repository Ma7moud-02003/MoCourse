import { LoginThrottle } from './login-throttle';

describe('LoginThrottle', () => {
  afterEach(() => jest.useRealTimers());

  it('lets an account through until the limit, then holds it with a wait', () => {
    const throttle = new LoginThrottle(3, 60_000);
    for (let i = 0; i < 3; i++) {
      expect(throttle.retryAfterSeconds('01012345678')).toBe(0);
      throttle.recordFailure('01012345678');
    }
    expect(throttle.retryAfterSeconds('01012345678')).toBeGreaterThan(0);
  });

  it('releases the account once the window ends', () => {
    jest.useFakeTimers();
    const throttle = new LoginThrottle(1, 60_000);
    throttle.recordFailure('01012345678');
    expect(throttle.retryAfterSeconds('01012345678')).toBeGreaterThan(0);
    jest.advanceTimersByTime(60_001);
    expect(throttle.retryAfterSeconds('01012345678')).toBe(0);
  });

  it('a correct password starts the count over', () => {
    const throttle = new LoginThrottle(3, 60_000);
    throttle.recordFailure('01012345678');
    throttle.recordFailure('01012345678');
    throttle.clear('01012345678');
    throttle.recordFailure('01012345678');
    throttle.recordFailure('01012345678');
    throttle.recordFailure('01012345678');
    expect(throttle.retryAfterSeconds('01012345678')).toBeGreaterThan(0);
    throttle.clear('01012345678');
    expect(throttle.retryAfterSeconds('01012345678')).toBe(0);
  });

  it('holds one account without holding another', () => {
    const throttle = new LoginThrottle(1, 60_000);
    throttle.recordFailure('01012345678');
    expect(throttle.retryAfterSeconds('01012345678')).toBeGreaterThan(0);
    expect(throttle.retryAfterSeconds('01098765432')).toBe(0);
  });

  it('treats the same number typed in different shapes as one account', () => {
    const throttle = new LoginThrottle(1, 60_000);
    throttle.recordFailure('01012345678');
    expect(throttle.retryAfterSeconds('+201012345678')).toBeGreaterThan(0);
    expect(throttle.retryAfterSeconds('0101 234 5678')).toBeGreaterThan(0);
  });

  it('treats an email in any capitalisation as one account', () => {
    const throttle = new LoginThrottle(1, 60_000);
    throttle.recordFailure('Teacher@Example.com');
    expect(throttle.retryAfterSeconds('teacher@example.com')).toBeGreaterThan(0);
  });

  it('ignores an empty identifier instead of bucketing every blank attempt together', () => {
    const throttle = new LoginThrottle(1, 60_000);
    throttle.recordFailure('');
    throttle.recordFailure('   ');
    expect(throttle.retryAfterSeconds('')).toBe(0);
  });
});
