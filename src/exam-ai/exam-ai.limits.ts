import { HttpException, HttpStatus } from '@nestjs/common';

// Groq's free tier is 1000 requests a day now and drops to 100 a day from 14 Dec, so the server
// keeps its own ceiling well under that: a per-teacher daily cap (a teacher gets a handful of
// tries, not an infinite button) and a global daily cap shared by everyone.
// The counts live in memory: one warm server instance counts exactly, and Groq's own quota stays
// the hard ceiling across instances.
function wholeNumber(raw: string | undefined, fallback: number): number {
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : fallback;
}

export class ExamAiLimiter {
  static perTeacherDay() {
    return wholeNumber(process.env.EXAM_AI_PER_TEACHER_DAY, 5);
  }
  static globalDay() {
    return wholeNumber(process.env.EXAM_AI_GLOBAL_DAY, 80);
  }

  private day = new Map<number, { day: string; count: number }>();
  private global = { day: '', count: 0 };

  // Count one attempt for this teacher. Throws 429 when he, or the whole platform, is over the day.
  take(
    teacherId: number,
    now = Date.now(),
  ): { leftToday: number; leftForEveryoneToday: number } {
    const today = new Date(now).toISOString().slice(0, 10);
    const perTeacher = ExamAiLimiter.perTeacherDay();
    const globalCap = ExamAiLimiter.globalDay();

    const d = this.day.get(teacherId);
    const mine = !d || d.day !== today ? { day: today, count: 0 } : d;
    if (this.global.day !== today) this.global = { day: today, count: 0 };

    if (mine.count >= perTeacher) {
      throw new HttpException(
        `وصلت لحد توليد الامتحانات النهارده (${perTeacher} امتحانات). جرب تاني بكرة`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (this.global.count >= globalCap) {
      throw new HttpException(
        'توليد الامتحانات وصل حده النهارده على المنصة. جرب تاني بكرة',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    mine.count += 1;
    this.global.count += 1;
    this.day.set(teacherId, mine);

    return {
      leftToday: perTeacher - mine.count,
      leftForEveryoneToday: globalCap - this.global.count,
    };
  }
}
