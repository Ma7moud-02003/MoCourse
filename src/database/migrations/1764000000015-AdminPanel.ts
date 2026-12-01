import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Admin panel.
 * - users."suspended": a suspended account cannot log in
 * - courses."adminHiddenReason": why the admin hid a course ('admin' or 'teacher_suspended'), empty when not hidden by the admin
 * - admin_logs: one row for every action an admin takes
 * Running it twice is harmless (IF NOT EXISTS).
 */
export class AdminPanel1764000000015 implements MigrationInterface {
  name = 'AdminPanel1764000000015';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "suspended" boolean NOT NULL DEFAULT false`);
    await queryRunner.query(`ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "adminHiddenReason" character varying(20)`);
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "admin_logs" (
      "id" SERIAL NOT NULL,
      "adminId" integer NOT NULL,
      "action" character varying(60) NOT NULL,
      "targetType" character varying(30) NOT NULL,
      "targetId" integer,
      "details" character varying(500),
      "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
      CONSTRAINT "PK_admin_logs" PRIMARY KEY ("id")
    )`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_admin_logs_createdAt" ON "admin_logs" ("createdAt")`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "admin_logs"`);
    await queryRunner.query(`ALTER TABLE "courses" DROP COLUMN IF EXISTS "adminHiddenReason"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "suspended"`);
  }
}
