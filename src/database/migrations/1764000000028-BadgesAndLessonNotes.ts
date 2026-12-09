import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Wave 4, first two features.
 *
 * - `student_badge_entity`: a badge a student earned (the rules are in src/badges/badges.calc.ts).
 *   One row per student, badge and course (course 0 = not about one course).
 * - `lesson_notes`: a student's private note on a lesson, optionally at a second of the video.
 *
 * Every statement is safe to run twice. Nothing existing is read or changed.
 */
export class BadgesAndLessonNotes1764000000028 implements MigrationInterface {
  name = 'BadgesAndLessonNotes1764000000028';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "student_badge_entity" (
        "id" SERIAL PRIMARY KEY,
        "userId" integer NOT NULL,
        "code" character varying(40) NOT NULL,
        "courseId" integer NOT NULL DEFAULT 0,
        "earnedAt" timestamptz NOT NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "FK_945c8147d8d1b0cbb7c722b116b" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_student_badge" ON "student_badge_entity" ("userId", "code", "courseId")`);

    await q.query(`
      CREATE TABLE IF NOT EXISTS "lesson_notes" (
        "id" SERIAL PRIMARY KEY,
        "userId" integer NOT NULL,
        "lessonId" integer NOT NULL,
        "body" text NOT NULL,
        "second" integer,
        "createdAt" timestamptz NOT NULL DEFAULT now(),
        "updatedAt" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "FK_678b5be5f64d8ec9ebe0d02dc27" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_b401460a5e33e637ede35430973" FOREIGN KEY ("lessonId") REFERENCES "lessons"("id") ON DELETE CASCADE
      )
    `);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_lesson_notes_user_lesson" ON "lesson_notes" ("userId", "lessonId")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "lesson_notes"`);
    await q.query(`DROP TABLE IF EXISTS "student_badge_entity"`);
  }
}
