import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The teacher's question bank.
 *
 * - `bank_question_entity`: one question the teacher wrote, with its type, its difficulty
 *   (سهل / متوسط / صعب), the grade and the lesson it belongs to.
 * - `bank_choice_entity`: its answer choices.
 * - `question_entity."bankQuestionId"`: which bank question an exam question was copied from.
 *
 * The backfill at the end copies every question that already exists in an exam into the bank, so the
 * teacher opens the bank and finds the questions he has already written. It runs once: a question
 * that already has a bank id is skipped.
 *
 * Every statement is safe to run twice.
 */
export class QuestionBank1764000000027 implements MigrationInterface {
  name = 'QuestionBank1764000000027';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "bank_question_entity" (
        "id" SERIAL PRIMARY KEY,
        "teacherId" integer NOT NULL,
        "grade" character varying(20),
        "courseId" integer,
        "sectionId" integer,
        "lessonId" integer,
        "type" character varying(20) NOT NULL DEFAULT 'mcq',
        "difficulty" character varying(20) NOT NULL DEFAULT 'medium',
        "question" text NOT NULL,
        "mark" integer NOT NULL DEFAULT 1,
        "imageUrl" text,
        "imagePublicId" character varying(255),
        "originQuizId" integer,
        "originQuestionId" integer,
        "createdAt" timestamp NOT NULL DEFAULT now(),
        "updatedAt" timestamp NOT NULL DEFAULT now(),
        CONSTRAINT "FK_bank_question_entity_teacher" FOREIGN KEY ("teacherId") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_bank_question_entity_course" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_bank_question_entity_section" FOREIGN KEY ("sectionId") REFERENCES "sections"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_bank_question_entity_lesson" FOREIGN KEY ("lessonId") REFERENCES "lessons"("id") ON DELETE SET NULL
      )
    `);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_bank_questions_teacher" ON "bank_question_entity" ("teacherId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_bank_questions_grade" ON "bank_question_entity" ("grade")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_bank_questions_lesson" ON "bank_question_entity" ("lessonId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_bank_questions_difficulty" ON "bank_question_entity" ("difficulty")`);

    await q.query(`
      CREATE TABLE IF NOT EXISTS "bank_choice_entity" (
        "id" SERIAL PRIMARY KEY,
        "text" text NOT NULL,
        "isCorrect" boolean NOT NULL DEFAULT false,
        "order" integer NOT NULL DEFAULT 1,
        "questionId" integer NOT NULL,
        CONSTRAINT "FK_bank_choice_entity_question" FOREIGN KEY ("questionId") REFERENCES "bank_question_entity"("id") ON DELETE CASCADE
      )
    `);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_bank_choices_question" ON "bank_choice_entity" ("questionId")`);

    // which bank question an exam question came from
    await q.query(`ALTER TABLE "question_entity" ADD COLUMN IF NOT EXISTS "bankQuestionId" integer`);

    // ---- fill the bank with the questions the exams already have ----
    // the mapping is kept in a temporary table so the choices can follow their question and the
    // exam question can remember where it was copied to
    await q.query(`CREATE TEMP TABLE IF NOT EXISTS "bank_backfill" ("questionId" integer PRIMARY KEY, "bankId" integer NOT NULL) ON COMMIT DROP`);
    await q.query(`DELETE FROM "bank_backfill"`);

    await q.query(`
      WITH copied AS (
        INSERT INTO "bank_question_entity"
          ("teacherId","grade","courseId","sectionId","lessonId","type","difficulty","question","mark","imageUrl","imagePublicId","originQuizId","originQuestionId","createdAt","updatedAt")
        SELECT
          c."instractorId",
          c."level"::text,
          quiz."courseId",
          quiz."sectionId",
          quiz."lessonId",
          question."type"::text,
          'medium',
          question."question",
          question."mark",
          question."imageUrl",
          question."imagePublicId",
          question."quizId",
          question."id",
          question."createdAt",
          question."updatedAt"
        FROM "question_entity" question
        JOIN "quiz_entity" quiz ON quiz."id" = question."quizId"
        JOIN "courses" c ON c."id" = quiz."courseId"
        WHERE question."bankQuestionId" IS NULL
          AND c."instractorId" IS NOT NULL
        RETURNING "id", "originQuestionId"
      )
      INSERT INTO "bank_backfill" ("questionId","bankId")
      SELECT "originQuestionId", "id" FROM copied
    `);

    await q.query(`
      UPDATE "question_entity" question
      SET "bankQuestionId" = backfill."bankId"
      FROM "bank_backfill" backfill
      WHERE question."id" = backfill."questionId"
    `);

    await q.query(`
      INSERT INTO "bank_choice_entity" ("text","isCorrect","order","questionId")
      SELECT choice."text", choice."isCorrect", choice."order", backfill."bankId"
      FROM "choice_entity" choice
      JOIN "bank_backfill" backfill ON backfill."questionId" = choice."questionId"
    `);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "question_entity" DROP COLUMN IF EXISTS "bankQuestionId"`);
    await q.query(`DROP TABLE IF EXISTS "bank_choice_entity"`);
    await q.query(`DROP TABLE IF EXISTS "bank_question_entity"`);
  }
}
