import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The teacher closes a course himself: until then a student who finished the lessons waits, and no
 * certificate is issued. Additive and safe to run twice.
 */
export class CourseFinished1764000000020 implements MigrationInterface {
  name = 'CourseFinished1764000000020';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "isFinished" boolean NOT NULL DEFAULT false`);
    await q.query(`ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "finishedAt" timestamp`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "courses" DROP COLUMN IF EXISTS "finishedAt"`);
    await q.query(`ALTER TABLE "courses" DROP COLUMN IF EXISTS "isFinished"`);
  }
}
