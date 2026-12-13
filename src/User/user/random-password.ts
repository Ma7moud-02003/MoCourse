import { randomInt } from 'crypto';

// no 0/O, 1/l/I: the admin reads this password out loud or types it for the student
const LETTERS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ';
const DIGITS = '23456789';

/** A random password the admin can hand to a student: letters and digits, at least one of each. */
export function randomPassword(length = 10): string {
  const all = LETTERS + DIGITS;
  const chars: string[] = [LETTERS[randomInt(LETTERS.length)], DIGITS[randomInt(DIGITS.length)]];
  while (chars.length < length) chars.push(all[randomInt(all.length)]);
  // shuffle, so the letter and the digit are not always first
  for (let i = chars.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}
