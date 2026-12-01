import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Public teacher page: four optional columns on users.
 * - slug: the personal link name (unique, lower case). Existing teachers get "teacher-<id>" so their page works
 *   right away; they can change it in Settings. New teachers get a link made from their name on first visit to Settings.
 * - bio, city, subject: shown on the page.
 * Running it twice is harmless (IF NOT EXISTS).
 */
export class TeacherPage1764000000017 implements MigrationInterface {
  name = 'TeacherPage1764000000017';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "slug" character varying(40)`);
    await queryRunner.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "bio" character varying(600)`);
    await queryRunner.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "city" character varying(60)`);
    await queryRunner.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "subject" character varying(60)`);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_users_slug" ON "users" ("slug")`);
    await queryRunner.query(`UPDATE "users" SET "slug" = 'teacher-' || "id" WHERE "role" = 'Instructor' AND "slug" IS NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "UQ_users_slug"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "subject"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "city"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "bio"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "slug"`);
  }
}
