import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The teacher's monthly reminder (src/commission/invoice-reminder.service.ts).
 *
 * - `notification_entity_type_enum` gets the new value `commission`, so a reminder can be a
 *   notification of its own kind and the app can open "مستحقات المنصة" when it is tapped.
 * - `commission_invoices.remindedAt` records when the "due in a few days" reminder went out, so the
 *   daily cron job never sends the same reminder twice.
 *
 * Safe to run twice. Nothing existing is read or changed; no row is rewritten.
 */
export class CommissionReminder1764000000031 implements MigrationInterface {
  name = 'CommissionReminder1764000000031';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TYPE "notification_entity_type_enum" ADD VALUE IF NOT EXISTS 'commission'`);
    await q.query(`ALTER TABLE "commission_invoices" ADD COLUMN IF NOT EXISTS "remindedAt" timestamptz`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "commission_invoices" DROP COLUMN IF EXISTS "remindedAt"`);
    // a value added to an enum is not removed on the way back: Postgres cannot drop one value, and any
    // notification already written with it would have to go first.
  }
}
