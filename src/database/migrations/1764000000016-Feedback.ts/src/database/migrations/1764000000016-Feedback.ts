import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Complaints and suggestions from teachers to the admin.
 * - feedback_messages: one row per message, the admin's reply on the same row
 * Running it twice is harmless (IF NOT EXISTS).
 */
export class Feedback1764000000016 implements MigrationInterface {
  name = 'Feedback1764000000016';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "feedback_messages" (
      "id" SERIAL NOT NULL,
      "teacherId" integer NOT NULL,
      "type" character varying(12) NOT NULL,
      "subject" character varying(150) NOT NULL,
      "body" text NOT NULL,
      "status" character varying(10) NOT NULL DEFAULT 'new',
      "adminReply" text,
      "repliedAt" TIMESTAMP,
      "repliedById" integer,
      "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
      CONSTRAINT "PK_feedback_messages" PRIMARY KEY ("id")
    )`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_feedback_teacher" ON "feedback_messages" ("teacherId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_feedback_status" ON "feedback_messages" ("status")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "feedback_messages"`);
  }
}
