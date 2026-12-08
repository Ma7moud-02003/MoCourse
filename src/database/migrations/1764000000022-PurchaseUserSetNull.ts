import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A payment record outlives the account it belongs to: accounting keeps it for 5 years, so deleting a
 * student must not be stopped by his payment rows. The row stays (amount, transfer number, dates,
 * status) and loses only the link to the person, which is what ON DELETE SET NULL does.
 *
 * Safe to run twice: the constraint is dropped first and the column is set nullable in place.
 */
export class PurchaseUserSetNull1764000000022 implements MigrationInterface {
  name = 'PurchaseUserSetNull1764000000022';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "purchase" DROP CONSTRAINT IF EXISTS "FK_33520b6c46e1b3971c0a649d38b"`);
    await q.query(`ALTER TABLE "purchase" ALTER COLUMN "userId" DROP NOT NULL`);
    await q.query(
      `ALTER TABLE "purchase" ADD CONSTRAINT "FK_33520b6c46e1b3971c0a649d38b" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    // a row whose student is gone cannot get its link back, and deleting a financial record is worse than
    // keeping it unlinked: the column stays nullable, only the old delete rule comes back
    await q.query(`ALTER TABLE "purchase" DROP CONSTRAINT IF EXISTS "FK_33520b6c46e1b3971c0a649d38b"`);
    await q.query(
      `ALTER TABLE "purchase" ADD CONSTRAINT "FK_33520b6c46e1b3971c0a649d38b" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE NO ACTION ON UPDATE NO ACTION`,
    );
  }
}
