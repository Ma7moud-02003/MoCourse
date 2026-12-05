import { HttpException, HttpStatus } from '@nestjs/common';

// The free Gemini tier allows 15 requests a minute and 500 a day.
// The server keeps its own count so a busy teacher is stopped here, with a clear Arabic message,
// instead of collecting Google's errors. The counts live in memory: one warm server instance
// counts exactly, and Google's own quota stays the hard ceiling across instances.
export class ExamAiLimiter {
  static readonly PER_MINUTE = 15;
  static readonly PER_DAY = 500;

  private minute = new Map<number, { start: number; count: number }>();
  private day = new Map<number, { day: string; count: number }>();

  // Count one attempt for this teacher. Throws 429 when he is over a limit.
  take(teacherId: number, now = Date.now()): { leftThisMinute: number; leftToday: number } {
    const today = new Date(now).toISOString().slice(0, 10);

    const m = this.minute.get(teacherId);
    const minute = !m || now - m.start >= 60_000 ? { start: now, count: 0 } : m;
    const d = this.day.get(teacherId);
    const day = !d || d.day !== today ? { day: today, count: 0 } : d;

    if (day.count >= ExamAiLimiter.PER_DAY) {
      throw new HttpException(
        'وصلت لحد توليد الامتحانات لليوم. جرب تاني بكرة',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (minute.count >= ExamAiLimiter.PER_MINUTE) {
      throw new HttpException(
        'طلبات كتير في وقت قصير. استنى دقيقة وجرب تاني',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    minute.count += 1;
    day.count += 1;
    this.minute.set(teacherId, minute);
    this.day.set(teacherId, day);

    return {
      leftThisMinute: ExamAiLimiter.PER_MINUTE - minute.count,
      leftToday: ExamAiLimiter.PER_DAY - day.count,
    };
  }
}
