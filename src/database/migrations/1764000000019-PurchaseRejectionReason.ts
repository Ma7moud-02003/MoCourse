import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The reason a teacher (or his assistant) refused a payment proof, so the student is told what is wrong
 * instead of a bare "rejected". Additive and safe to run twice.
 */
export class PurchaseRejectionReason1764000000019 implements MigrationInterface {
  name = 'PurchaseRejectionReason1764000000019';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "purchase" ADD COLUMN IF NOT EXISTS "rejectionReason" character varying(500)`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "purchase" DROP COLUMN IF EXISTS "rejectionReason"`);
  }
}
