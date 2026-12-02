import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A teacher can suspend one student from one course (for example after a leaked video).
 * enrollments.suspendedAt: empty = active, a date = suspended since then. Existing rows stay active.
 * Running it twice is harmless (IF NOT EXISTS).
 */
export class EnrollmentSuspend1764000000018 implements MigrationInterface {
  name = 'EnrollmentSuspend1764000000018';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "enrollments" ADD COLUMN IF NOT EXISTS "suspendedAt" TIMESTAMP`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "enrollments" DROP COLUMN IF EXISTS "suspendedAt"`);
  }
}
