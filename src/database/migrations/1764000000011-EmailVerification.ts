import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Email confirmation code for sign-up.
 * Adds 4 columns to users (code hash, expiry, wrong tries, last send time).
 * Every account that exists today is marked verified, so nobody is locked out.
 * Running it twice is harmless (IF NOT EXISTS).
 */
export class EmailVerification1764000000011 implements MigrationInterface {
  name = 'EmailVerification1764000000011';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "emailCodeHash" character varying(64)`);
    await queryRunner.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "emailCodeExpiresAt" TIMESTAMP`);
    await queryRunner.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "emailCodeAttempts" integer NOT NULL DEFAULT 0`);
    await queryRunner.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "emailCodeSentAt" TIMESTAMP`);
    await queryRunner.query(`UPDATE "users" SET "isVerified" = true WHERE "isVerified" = false`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "emailCodeSentAt"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "emailCodeAttempts"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "emailCodeExpiresAt"`);
    await queryRunner.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "emailCodeHash"`);
  }
}
