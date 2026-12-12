import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Platform commission (10% of a teacher's monthly earnings, first month free).
 *
 * Additive and safe to run twice. Nothing here changes what the app does until COMMISSION_ENABLED is
 * set to true, and the invoices themselves are only written when that flag is on.
 */
export class PlatformCommission1764000000023 implements MigrationInterface {
  name = 'PlatformCommission1764000000023';

  public async up(q: QueryRunner): Promise<void> {
    // When the transfer was accepted: the instant a month's earnings belong to. "enrolledAt" is an
    // update stamp that moves on every write of the row, so it cannot carry this.
    await q.query(`ALTER TABLE "purchase" ADD COLUMN IF NOT EXISTS "paidAt" timestamptz`);
    // existing accepted rows: their update stamp is the best record of when they were accepted.
    // Those values were written as wall-clock UTC by PostgreSQL, hence AT TIME ZONE 'UTC'.
    await q.query(
      `UPDATE "purchase" SET "paidAt" = "enrolledAt" AT TIME ZONE 'UTC'
        WHERE status = 'PAID' AND "paidAt" IS NULL AND "enrolledAt" IS NOT NULL`,
    );

    await q.query(`CREATE TABLE IF NOT EXISTS "commission_invoices" (
      "id" SERIAL NOT NULL,
      "teacherId" integer NOT NULL,
      "period" character varying(7) NOT NULL,
      "earnings" integer NOT NULL DEFAULT 0,
      "amount" integer NOT NULL DEFAULT 0,
      "ratePercent" integer NOT NULL DEFAULT 10,
      "status" character varying(20) NOT NULL DEFAULT 'pending',
      "dueAt" TIMESTAMP WITH TIME ZONE,
      "paidAt" TIMESTAMP WITH TIME ZONE,
      "markedPaidById" integer,
      "submittedAt" TIMESTAMP WITH TIME ZONE,
      "teacherNote" character varying(300),
      "adminNote" character varying(300),
      "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
      "updatedAt" TIMESTAMP NOT NULL DEFAULT now(),
      CONSTRAINT "PK_commission_invoices" PRIMARY KEY ("id")
    )`);
    await q.query(`DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FK_commission_invoices_teacher') THEN
          ALTER TABLE "commission_invoices" ADD CONSTRAINT "FK_commission_invoices_teacher"
            FOREIGN KEY ("teacherId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE NO ACTION;
        END IF;
      END $$;`);
    await q.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "UQ_commission_invoice_teacher_period" ON "commission_invoices" ("teacherId", "period")`,
    );
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_commission_invoices_teacher" ON "commission_invoices" ("teacherId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_commission_invoices_period" ON "commission_invoices" ("period")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "commission_invoices"`);
    await q.query(`ALTER TABLE "purchase" DROP COLUMN IF EXISTS "paidAt"`);
  }
}
