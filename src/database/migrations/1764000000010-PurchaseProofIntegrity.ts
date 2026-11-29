import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Fake-receipt protection and the teacher's "today's transfers" page.
 * Adds to purchase:
 * - submittedAt: when the student sent the payment proof (the today page filters on it)
 * - proofHash: sha256 of the receipt image, so a reused screenshot is caught
 * - suspicious / suspiciousReason: a mark for the teacher, e.g. the course price changed after the request
 * - indexes on transactionId and proofHash for the duplicate lookups
 * Only adds columns and indexes: no data is changed, and running it twice is harmless (IF NOT EXISTS).
 * Names and columns match the entity decorators, so `migration:drift` stays at "no drift".
 */
export class PurchaseProofIntegrity1764000000010 implements MigrationInterface {
  name = 'PurchaseProofIntegrity1764000000010';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "purchase" ADD COLUMN IF NOT EXISTS "submittedAt" TIMESTAMP`);
    await queryRunner.query(`ALTER TABLE "purchase" ADD COLUMN IF NOT EXISTS "proofHash" character varying(64)`);
    await queryRunner.query(`ALTER TABLE "purchase" ADD COLUMN IF NOT EXISTS "suspicious" boolean NOT NULL DEFAULT false`);
    await queryRunner.query(`ALTER TABLE "purchase" ADD COLUMN IF NOT EXISTS "suspiciousReason" character varying(500)`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_purchase_transactionId" ON "purchase" ("transactionId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_purchase_proofHash" ON "purchase" ("proofHash")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_purchase_proofHash"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "IDX_purchase_transactionId"`);
    await queryRunner.query(`ALTER TABLE "purchase" DROP COLUMN IF EXISTS "suspiciousReason"`);
    await queryRunner.query(`ALTER TABLE "purchase" DROP COLUMN IF EXISTS "suspicious"`);
    await queryRunner.query(`ALTER TABLE "purchase" DROP COLUMN IF EXISTS "proofHash"`);
    await queryRunner.query(`ALTER TABLE "purchase" DROP COLUMN IF EXISTS "submittedAt"`);
  }
}
