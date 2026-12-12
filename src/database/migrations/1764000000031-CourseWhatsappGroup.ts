import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The teacher's WhatsApp group link on a course: one new, empty-by-default column.
 *
 * - `courses."whatsappGroupUrl"`: a chat.whatsapp.com invite (or a whatsapp.com channel/invite link),
 *   checked by the API before it is saved. NULL = the course has no group, and the course page shows no button.
 *
 * No existing column or row is changed or read. Safe to run twice.
 */
export class CourseWhatsappGroup1764000000031 implements MigrationInterface {
  name = 'CourseWhatsappGroup1764000000031';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "whatsappGroupUrl" character varying(200)`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "courses" DROP COLUMN IF EXISTS "whatsappGroupUrl"`);
  }
}
