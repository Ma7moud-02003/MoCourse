import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * الواجب: the teacher writes a homework on a lesson, the student photographs his solution and hands
 * it in, the teacher corrects it.
 *
 * - `homework`: one assignment. `courseId` is copied from the lesson so the course's homework is one
 *   query. Deleting the lesson (or the course) deletes its homework.
 * - `homework_submission`: what one student handed in for one homework: up to four photos of his
 *   solution (jsonb), an optional word from him, and the teacher's correction (mark + words).
 *   One row per student per homework, so handing in again replaces the photos instead of adding rows.
 *
 * Also adds the `homework` value to the notifications enum, so "a new homework" and "your homework
 * was corrected" can reach the student.
 *
 * No existing table, column or row is changed. Every statement is safe to run twice.
 */
export class Homework1764000000028 implements MigrationInterface {
  name = 'Homework1764000000028';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "homework" (
        "id" SERIAL PRIMARY KEY,
        "teacherId" integer NOT NULL,
        "courseId" integer NOT NULL,
        "lessonId" integer NOT NULL,
        "title" character varying(120) NOT NULL,
        "instructions" text NOT NULL,
        "dueAt" timestamp,
        "maxMark" integer,
        "createdAt" timestamp NOT NULL DEFAULT now(),
        "updatedAt" timestamp NOT NULL DEFAULT now(),
        CONSTRAINT "FK_homework_teacher" FOREIGN KEY ("teacherId") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_homework_course" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_homework_lesson" FOREIGN KEY ("lessonId") REFERENCES "lessons"("id") ON DELETE CASCADE
      )
    `);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_homework_teacher" ON "homework" ("teacherId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_homework_course" ON "homework" ("courseId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_homework_lesson" ON "homework" ("lessonId")`);

    await q.query(`
      CREATE TABLE IF NOT EXISTS "homework_submission" (
        "id" SERIAL PRIMARY KEY,
        "homeworkId" integer NOT NULL,
        "studentId" integer NOT NULL,
        "images" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "note" text,
        "submittedAt" timestamp NOT NULL DEFAULT now(),
        "reviewedAt" timestamp,
        "mark" integer,
        "feedback" text,
        "updatedAt" timestamp NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_homework_submission_homework_student" UNIQUE ("homeworkId", "studentId"),
        CONSTRAINT "FK_homework_submission_homework" FOREIGN KEY ("homeworkId") REFERENCES "homework"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_homework_submission_student" FOREIGN KEY ("studentId") REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_homework_submission_homework" ON "homework_submission" ("homeworkId")`,
    );
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_homework_submission_student" ON "homework_submission" ("studentId")`,
    );

    // the two new kinds of notification ("a new homework", "your homework was corrected")
    await q.query(`ALTER TYPE "public"."notification_entity_type_enum" ADD VALUE IF NOT EXISTS 'homework'`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "homework_submission"`);
    await q.query(`DROP TABLE IF EXISTS "homework"`);
    // the enum value stays: PostgreSQL cannot take one value out of an enum type, and nothing
    // reads it once the tables are gone.
  }
}
