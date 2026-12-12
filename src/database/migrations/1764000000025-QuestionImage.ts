import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * An optional picture on a question: the Cloudinary URL and its public id (so the file can be deleted
 * with the question). Both columns are nullable, so every existing question keeps working untouched.
 * Safe to run twice.
 */
export class QuestionImage1764000000025 implements MigrationInterface {
  name = 'QuestionImage1764000000025';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "question_entity" ADD COLUMN IF NOT EXISTS "imageUrl" text`);
    await q.query(`ALTER TABLE "question_entity" ADD COLUMN IF NOT EXISTS "imagePublicId" character varying(255)`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "question_entity" DROP COLUMN IF EXISTS "imagePublicId"`);
    await q.query(`ALTER TABLE "question_entity" DROP COLUMN IF EXISTS "imageUrl"`);
  }
}
