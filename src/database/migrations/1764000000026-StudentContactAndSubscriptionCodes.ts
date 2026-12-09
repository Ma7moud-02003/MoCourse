import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Wave 1 of the new feature list.
 *
 * - the student's own phone and his guardian's WhatsApp number (contact data only: the email stays the login)
 * - subscription codes: one code, one course, one student, single use, can expire and can be revoked
 * - the wrong-code counter behind the hourly limit
 * - free enrolment by email, with the invite waiting until that email has an account
 * - on a purchase row: where the student got in ('manual' transfer or 'code'), and which code opened it
 *
 * Every statement is safe to run twice, so a half-applied migration can simply be run again.
 */
export class StudentContactAndSubscriptionCodes1764000000026 implements MigrationInterface {
  name = 'StudentContactAndSubscriptionCodes1764000000026';

  public async up(q: QueryRunner): Promise<void> {
    // contact fields
    await q.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "phone" character varying(20)`);
    await q.query(`ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "guardianWhatsapp" character varying(20)`);

    // how the student got into a course
    await q.query(`ALTER TABLE "purchase" ADD COLUMN IF NOT EXISTS "source" character varying(20) NOT NULL DEFAULT 'manual'`);
    await q.query(`ALTER TABLE "purchase" ADD COLUMN IF NOT EXISTS "subscriptionCodeId" integer`);

    // the codes themselves
    await q.query(`
      CREATE TABLE IF NOT EXISTS "subscription_codes" (
        "id" SERIAL PRIMARY KEY,
        "code" character varying(16) NOT NULL,
        "courseId" integer NOT NULL,
        "sectionId" integer,
        "teacherId" integer NOT NULL,
        "studentEmail" character varying(190),
        "expiresAt" timestamptz,
        "revokedAt" timestamptz,
        "usedAt" timestamptz,
        "usedById" integer,
        "purchaseId" integer,
        "createdAt" timestamp NOT NULL DEFAULT now(),
        CONSTRAINT "FK_subscription_codes_course" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_subscription_codes_section" FOREIGN KEY ("sectionId") REFERENCES "sections"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_subscription_codes_teacher" FOREIGN KEY ("teacherId") REFERENCES "users"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_subscription_codes_usedBy" FOREIGN KEY ("usedById") REFERENCES "users"("id") ON DELETE SET NULL
      )
    `);
    // a database that already ran an earlier version of this migration gets the column added here
    await q.query(`ALTER TABLE "subscription_codes" ADD COLUMN IF NOT EXISTS "sectionId" integer`);
    await q.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'FK_subscription_codes_section') THEN
          ALTER TABLE "subscription_codes"
            ADD CONSTRAINT "FK_subscription_codes_section" FOREIGN KEY ("sectionId")
            REFERENCES "sections"("id") ON DELETE CASCADE;
        END IF;
      END $$;
    `);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_subscription_codes_code" ON "subscription_codes" ("code")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_subscription_codes_section" ON "subscription_codes" ("sectionId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_subscription_codes_course" ON "subscription_codes" ("courseId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_subscription_codes_teacher" ON "subscription_codes" ("teacherId")`);

    // wrong codes tried by one student, so the hourly limit needs no reset job
    await q.query(`
      CREATE TABLE IF NOT EXISTS "subscription_code_attempts" (
        "id" SERIAL PRIMARY KEY,
        "userId" integer NOT NULL,
        "attemptedAt" timestamptz NOT NULL DEFAULT now(),
        "createdAt" timestamp NOT NULL DEFAULT now()
      )
    `);
    await q.query(
      `CREATE INDEX IF NOT EXISTS "IDX_subscription_code_attempts_user_time" ON "subscription_code_attempts" ("userId", "attemptedAt")`,
    );

    // free enrolment by email
    await q.query(`
      CREATE TABLE IF NOT EXISTS "course_invites" (
        "id" SERIAL PRIMARY KEY,
        "courseId" integer NOT NULL,
        "teacherId" integer NOT NULL,
        "email" character varying(190) NOT NULL,
        "userId" integer,
        "status" character varying(20) NOT NULL DEFAULT 'pending',
        "token" character varying(64),
        "acceptedAt" timestamptz,
        "revokedAt" timestamptz,
        "createdAt" timestamp NOT NULL DEFAULT now(),
        CONSTRAINT "FK_course_invites_course" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_course_invites_teacher" FOREIGN KEY ("teacherId") REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_course_invites_email" ON "course_invites" ("email")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_course_invites_course" ON "course_invites" ("courseId")`);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_course_invites_token" ON "course_invites" ("token")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "course_invites"`);
    await q.query(`DROP TABLE IF EXISTS "subscription_code_attempts"`);
    await q.query(`DROP TABLE IF EXISTS "subscription_codes"`);
    await q.query(`ALTER TABLE "purchase" DROP COLUMN IF EXISTS "subscriptionCodeId"`);
    await q.query(`ALTER TABLE "purchase" DROP COLUMN IF EXISTS "source"`);
    await q.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "guardianWhatsapp"`);
    await q.query(`ALTER TABLE "users" DROP COLUMN IF EXISTS "phone"`);
  }
}
