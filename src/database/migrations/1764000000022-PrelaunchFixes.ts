import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Two additive changes, nothing is rewritten or deleted:
 * - sections."deletedAt": a deleted unit keeps its row and lessons (soft delete), so it can be restored.
 * - users: password reset link token (hash), expiry and last send time.
 * Running it twice is harmless (IF NOT EXISTS). Safe to run before the new code is deployed: the old code ignores the columns.
 */
export class PrelaunchFixes1764000000022 implements MigrationInterface {
  name = 'PrelaunchFixes1764000000022';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "sections" ADD COLUMN IF NOT EXISTS "deletedAt" TIMESTAMP`);
    await queryRunner.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "passwordResetHash" character varying(64)`);
    await queryRunner.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "passwordResetExpiresAt" TIMESTAMP`);
    await queryRunner.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "passwordResetSentAt" TIMESTAMP`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "passwordResetSentAt"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "passwordResetExpiresAt"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "passwordResetHash"`);
    await queryRunner.query(`ALTER TABLE "sections" DROP COLUMN IF EXISTS "deletedAt"`);
  }
}
