import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The result switch on an exam, for the exams that already exist.
 *
 * The column was added with a default of false and nothing ever wrote it, so every old exam is
 * sitting on false. Now that false means "hold the score back until the exam closes", those exams
 * have to be turned on to keep showing the result the way they do today. Nothing a teacher did
 * changes; only the column catches up with the behaviour he already has.
 *
 * Safe to run twice: the WHERE keeps it to rows that are not already on.
 */
export class QuizShowResultImmediatelyTrue1764000000024 implements MigrationInterface {
  name = 'QuizShowResultImmediatelyTrue1764000000024';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `UPDATE "quiz_entity" SET "showResultImmediately" = true WHERE "showResultImmediately" IS DISTINCT FROM true`,
    );
  }

  // Nothing to undo: false on an old exam was the column default, never a teacher's choice.
  public async down(): Promise<void> {
    // deliberately empty
  }
}
