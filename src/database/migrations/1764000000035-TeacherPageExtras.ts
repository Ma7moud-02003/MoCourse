import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The extras on a teacher's public page (src/teacher-page).
 *
 * - `users.whatsapp`       the number a visitor taps to open a chat with him (empty = no button)
 * - `users.introVideoUrl`  a YouTube or Vimeo link shown as "فيديو تعريفي"
 * - `users.trialLessonId`  the one lesson a visitor may watch before joining
 * - `users.verified`       the "موثّق" mark, granted by an admin only
 *
 * Safe to run twice. No existing row is read or changed; every new column is empty (or false).
 */
export class TeacherPageExtras1764000000035 implements MigrationInterface {
  name = 'TeacherPageExtras1764000000035';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "whatsapp" varchar(20)`);
    await q.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "introVideoUrl" varchar(300)`);
    await q.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "trialLessonId" int`);
    await q.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "verified" boolean NOT NULL DEFAULT false`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "verified"`);
    await q.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "trialLessonId"`);
    await q.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "introVideoUrl"`);
    await q.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "whatsapp"`);
  }
}
