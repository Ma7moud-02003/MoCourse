import { isPhoneText, normalizePhone } from './contact';

describe('student phone numbers', () => {
  it('keeps one shape, so a WhatsApp link never needs guessing', () => {
    expect(normalizePhone('01012345678')).toBe('+201012345678');
    expect(normalizePhone('0101 234 5678')).toBe('+201012345678');
    expect(normalizePhone('+20 101 234 5678')).toBe('+201012345678');
    expect(normalizePhone('00201012345678')).toBe('+201012345678');
    expect(normalizePhone('201012345678')).toBe('+201012345678');
    expect(normalizePhone('+966501234567')).toBe('+966501234567');
  });

  it('an empty field clears the number, and rubbish is refused', () => {
    expect(normalizePhone('')).toBeNull();
    expect(normalizePhone('   ')).toBeNull();
    expect(normalizePhone('abc')).toBeNull();
    expect(normalizePhone('123')).toBeNull();
    expect(isPhoneText('')).toBe(true);
    expect(isPhoneText('01012345678')).toBe(true);
    expect(isPhoneText('call me')).toBe(false);
  });
});
