import { BadRequestException } from '@nestjs/common';
import { QuestionDifficulty } from 'src/utils/enums/difficulty.enum';

/** How many questions of each difficulty the teacher asked for. */
export type PickCounts = { easy: number; medium: number; hard: number };

/** The most questions one click may take, so a slip of the finger cannot empty the bank. */
export const MAX_PICK_TOTAL = 100;

/**
 * Turn whatever the form sent into three whole, non-negative numbers and check the total.
 * Empty means zero, and asking for nothing at all is refused: it would look like it worked.
 */
export function normalizePick(input: {
  easy?: number | string | null;
  medium?: number | string | null;
  hard?: number | string | null;
}): PickCounts {
  const one = (value: number | string | null | undefined, label: string): number => {
    if (value === null || value === undefined || value === '') return 0;
    const number = Number(value);
    if (!Number.isInteger(number) || number < 0) {
      throw new BadRequestException(`عدد أسئلة ${label} لازم يكون رقم صحيح من صفر وطالع`);
    }
    return number;
  };
  const counts: PickCounts = {
    easy: one(input.easy, 'السهل'),
    medium: one(input.medium, 'المتوسط'),
    hard: one(input.hard, 'الصعب'),
  };
  const total = counts.easy + counts.medium + counts.hard;
  if (total < 1) throw new BadRequestException('اختار عدد أسئلة واحد على الأقل');
  if (total > MAX_PICK_TOTAL) {
    throw new BadRequestException(`أقصى عدد في المرة الواحدة ${MAX_PICK_TOTAL} سؤال`);
  }
  return counts;
}

/** What the pick found against what it asked for, so the teacher is told what is missing. */
export function pickReport(asked: PickCounts, found: PickCounts) {
  const shortfall: Partial<PickCounts> = {};
  const labels: Record<QuestionDifficulty, keyof PickCounts> = {
    [QuestionDifficulty.EASY]: 'easy',
    [QuestionDifficulty.MEDIUM]: 'medium',
    [QuestionDifficulty.HARD]: 'hard',
  };
  for (const key of ['easy', 'medium', 'hard'] as (keyof PickCounts)[]) {
    if (found[key] < asked[key]) shortfall[key] = asked[key] - found[key];
  }
  const totalFound = found.easy + found.medium + found.hard;
  const totalAsked = asked.easy + asked.medium + asked.hard;
  return {
    asked,
    found,
    totalAsked,
    totalFound,
    complete: totalFound === totalAsked,
    shortfall,
    labels,
  };
}
