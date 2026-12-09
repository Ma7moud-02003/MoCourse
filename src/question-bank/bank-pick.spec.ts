import { BadRequestException } from '@nestjs/common';
import { MAX_PICK_TOTAL, normalizePick, pickReport } from './bank-pick';

describe('the one-click pick counts', () => {
  it('reads the three numbers the form sent', () => {
    expect(normalizePick({ easy: 5, medium: 10, hard: 5 })).toEqual({ easy: 5, medium: 10, hard: 5 });
    // the form may send strings, and an empty box means zero
    expect(normalizePick({ easy: '3', medium: '', hard: null })).toEqual({ easy: 3, medium: 0, hard: 0 });
  });

  it('refuses a pick of nothing, a negative number, a fraction and too many', () => {
    expect(() => normalizePick({})).toThrow(BadRequestException);
    expect(() => normalizePick({ easy: 0, medium: 0, hard: 0 })).toThrow(BadRequestException);
    expect(() => normalizePick({ easy: -2 })).toThrow(BadRequestException);
    expect(() => normalizePick({ easy: 2.5 })).toThrow(BadRequestException);
    expect(() => normalizePick({ easy: MAX_PICK_TOTAL + 1 })).toThrow(BadRequestException);
  });

  it('says what is missing when the bank does not have enough', () => {
    const report = pickReport({ easy: 5, medium: 10, hard: 5 }, { easy: 5, medium: 4, hard: 0 });
    expect(report.complete).toBe(false);
    expect(report.totalAsked).toBe(20);
    expect(report.totalFound).toBe(9);
    expect(report.shortfall).toEqual({ medium: 6, hard: 5 });
  });

  it('is complete when every difficulty gave what was asked for', () => {
    const report = pickReport({ easy: 2, medium: 1, hard: 0 }, { easy: 2, medium: 1, hard: 0 });
    expect(report.complete).toBe(true);
    expect(report.shortfall).toEqual({});
  });
});
