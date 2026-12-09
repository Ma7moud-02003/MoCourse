import { ForbiddenException, Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  BADGES,
  BadgeFacts,
  BadgeProgress,
  CourseAverage,
  Earned,
  ExamRow,
  evaluate,
  progressFor,
} from './badges.calc';

export interface BadgeView {
  code: string;
  name: string;
  description: string;
  tier: string;
  earned: boolean;
  /** the first time he earned it */
  earnedAt: string | null;
  /** earned in the last 3 days */
  isNew: boolean;
  /** a course badge: one entry per course it was earned in */
  courses: { courseId: number; courseTitle: string; earnedAt: string }[];
  progress: BadgeProgress | null;
}

export interface BadgesResult {
  earnedCount: number;
  total: number;
  badges: BadgeView[];
}

const NEW_FOR_MS = 3 * 24 * 60 * 60 * 1000;

@Injectable()
export class BadgesService {
  constructor(private readonly db: DataSource) {}

  /** the student's own badges, locked ones included, with how far each is */
  async mine(userId: number): Promise<BadgesResult> {
    return this.build(userId, true);
  }

  /** what a teacher sees: the earned badges of a student who is in one of his courses */
  async forStudent(teacherId: number, studentId: number): Promise<BadgesResult> {
    const rows: unknown[] = await this.db.query(
      `SELECT 1 FROM enrollments e JOIN courses c ON c.id = e."courseId"
        WHERE e."userId" = $1 AND c."instractorId" = $2 LIMIT 1`,
      [studentId, teacherId],
    );
    if (rows.length === 0) throw new ForbiddenException('This student is not in one of your courses');
    const all = await this.build(studentId, false);
    return { ...all, badges: all.badges.filter((b) => b.earned) };
  }

  private async build(userId: number, withLocked: boolean): Promise<BadgesResult> {
    const facts = await this.facts(userId);
    const earned = evaluate(facts);
    await this.remember(userId, earned);

    const saved: { code: string; courseId: number; earnedAt: Date }[] = await this.db.query(
      `SELECT code, "courseId", "earnedAt" FROM student_badge_entity WHERE "userId" = $1 ORDER BY "earnedAt"`,
      [userId],
    );
    const ids = [...new Set(saved.map((s) => Number(s.courseId)).filter((id) => id > 0))];
    const titles = new Map<number, string>();
    if (ids.length > 0) {
      const rows: { id: number; title: string }[] = await this.db.query(`SELECT id, title FROM courses WHERE id = ANY($1::int[])`, [ids]);
      for (const r of rows) titles.set(Number(r.id), r.title);
    }

    const now = Date.now();
    const badges: BadgeView[] = BADGES.map((def) => {
      const mine = saved.filter((s) => s.code === def.code);
      const first = mine[0];
      return {
        code: def.code,
        name: def.name,
        description: def.description,
        tier: def.tier,
        earned: mine.length > 0,
        earnedAt: first ? new Date(first.earnedAt).toISOString() : null,
        isNew: mine.some((m) => now - new Date(m.earnedAt).getTime() < NEW_FOR_MS),
        courses: def.perCourse
          ? mine.map((m) => ({ courseId: Number(m.courseId), courseTitle: titles.get(Number(m.courseId)) ?? '', earnedAt: new Date(m.earnedAt).toISOString() }))
          : [],
        progress: mine.length > 0 ? null : progressFor(def.code, facts),
      };
    }).filter((b) => withLocked || b.earned);

    return { earnedCount: badges.filter((b) => b.earned).length, total: BADGES.length, badges };
  }

  /** write the badges he just earned; one he already has is left as it was */
  private async remember(userId: number, earned: Earned[]) {
    for (const e of earned) {
      await this.db.query(
        `INSERT INTO student_badge_entity ("userId", code, "courseId", "earnedAt") VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
        [userId, e.code, e.courseId ?? 0, e.earnedAt],
      );
    }
  }

  private async facts(userId: number): Promise<BadgeFacts> {
    const [exams, lessons, completed, averages] = await Promise.all([
      this.db.query(
        `SELECT q."courseId" AS course_id, q.id AS quiz_id,
                (a.score * 100.0 / q."totalMarks") AS percent, a."submittedAt" AS at
           FROM quiz_attempt_entity a
           JOIN quiz_entity q ON q.id = a."quizId"
          WHERE a."userId" = $1 AND a.submitted = true AND a."submittedAt" IS NOT NULL AND q."totalMarks" > 0
          ORDER BY a."submittedAt"`,
        [userId],
      ),
      this.db.query(
        `SELECT COALESCE(p."completedAt", p."updatedAt") AS at
           FROM progreses p WHERE p."userId" = $1 AND p.completed = true
          ORDER BY 1`,
        [userId],
      ),
      this.db.query(
        `SELECT e."courseId" AS course_id, COALESCE(e."completedAt", e."enrolledAt", now()) AS at
           FROM enrollments e WHERE e."userId" = $1 AND e.status = 'completed'`,
        [userId],
      ),
      this.db.query(
        `SELECT q."courseId" AS course_id, a."userId" AS user_id, AVG(a.score * 100.0 / q."totalMarks") AS average
           FROM quiz_attempt_entity a
           JOIN quiz_entity q ON q.id = a."quizId"
          WHERE a.submitted = true AND q."totalMarks" > 0
            AND q."courseId" IN (
              SELECT e."courseId" FROM enrollments e JOIN courses c ON c.id = e."courseId"
               WHERE e."userId" = $1 AND c."isFinished" = true)
          GROUP BY 1, 2`,
        [userId],
      ),
    ]);

    return {
      userId,
      exams: (exams as { course_id: number; quiz_id: number; percent: string; at: Date }[]).map(
        (r): ExamRow => ({ courseId: Number(r.course_id), quizId: Number(r.quiz_id), percent: Number(r.percent), submittedAt: new Date(r.at) }),
      ),
      lessonDoneAt: (lessons as { at: Date }[]).map((r) => new Date(r.at)),
      completedCourses: (completed as { course_id: number; at: Date }[]).map((r) => ({ courseId: Number(r.course_id), completedAt: new Date(r.at) })),
      closedCourseAverages: (averages as { course_id: number; user_id: number; average: string }[]).map(
        (r): CourseAverage => ({ courseId: Number(r.course_id), userId: Number(r.user_id), average: Number(r.average) }),
      ),
    };
  }
}
