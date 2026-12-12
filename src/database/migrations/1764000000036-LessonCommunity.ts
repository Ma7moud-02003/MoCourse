import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The community under a lesson (src/lesson-community): a student asks, and he, a classmate or
 * the teacher answers.
 *
 * One table, `lesson_questions`. `parentId` empty = a question, set = an answer to that question.
 * Both rows carry `lessonId` and `courseId`, so a lesson's thread and a course's questions are
 * one indexed read each. Deleting a lesson or a user takes their messages with it (CASCADE).
 *
 * Safe to run twice.
 */
export class LessonCommunity1764000000036 implements MigrationInterface {
  name = 'LessonCommunity1764000000036';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "lesson_questions" (
        "id" serial PRIMARY KEY,
        "lessonId" int NOT NULL REFERENCES "lessons"("id") ON DELETE CASCADE,
        "courseId" int NOT NULL,
        "userId" int NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
        "parentId" int,
        "body" text NOT NULL,
        "createdAt" timestamptz NOT NULL DEFAULT now()
      )`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_lesson_questions_lesson" ON "lesson_questions" ("lessonId", "createdAt")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_lesson_questions_parent" ON "lesson_questions" ("parentId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_lesson_questions_course" ON "lesson_questions" ("courseId", "createdAt")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_lesson_questions_user" ON "lesson_questions" ("userId")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "lesson_questions"`);
  }
}
