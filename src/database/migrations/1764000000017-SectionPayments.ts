import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Payment per section (with an optional whole-course price). Additive and safe to run twice.
 * - sections: price, discountPrice (empty = not sold on its own)
 * - courses: sellMode (COURSE | SECTION | BOTH), default COURSE, so every existing course behaves as before
 * - enrollments: wholeCourseAccess; every existing enrollment becomes true (nobody loses access)
 * - section_access: one row per paid section of a student (expiresAt empty = forever)
 * - purchase: sectionId (empty = whole course). The one-request-per-course rule becomes two partial rules:
 *   one whole-course request per student and course, and one request per student and section.
 */
export class SectionPayments1764000000017 implements MigrationInterface {
  name = 'SectionPayments1764000000017';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE "sections" ADD COLUMN IF NOT EXISTS "price" integer`);
    await q.query(`ALTER TABLE "sections" ADD COLUMN IF NOT EXISTS "discountPrice" integer`);
    await q.query(`ALTER TABLE "courses" ADD COLUMN IF NOT EXISTS "sellMode" character varying(10) NOT NULL DEFAULT 'COURSE'`);
    const hadColumn = await q.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'enrollments' AND column_name = 'wholeCourseAccess'`);
    await q.query(`ALTER TABLE "enrollments" ADD COLUMN IF NOT EXISTS "wholeCourseAccess" boolean NOT NULL DEFAULT false`);
    // existing students paid for the whole course (only when the column is new, so a second run never upgrades section buyers)
    if (!hadColumn.length) await q.query(`UPDATE "enrollments" SET "wholeCourseAccess" = true`);

    await q.query(`CREATE TABLE IF NOT EXISTS "section_access" (
      "id" SERIAL NOT NULL,
      "userId" integer NOT NULL,
      "sectionId" integer NOT NULL,
      "courseId" integer NOT NULL,
      "purchaseId" integer,
      "expiresAt" TIMESTAMP,
      "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
      CONSTRAINT "PK_section_access" PRIMARY KEY ("id"),
      CONSTRAINT "UQ_section_access_user_section" UNIQUE ("userId", "sectionId"),
      CONSTRAINT "FK_section_access_user" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE,
      CONSTRAINT "FK_section_access_section" FOREIGN KEY ("sectionId") REFERENCES "sections"("id") ON DELETE CASCADE,
      CONSTRAINT "FK_section_access_course" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE,
      CONSTRAINT "FK_section_access_purchase" FOREIGN KEY ("purchaseId") REFERENCES "purchase"("id") ON DELETE SET NULL
    )`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_section_access_user" ON "section_access" ("userId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_section_access_section" ON "section_access" ("sectionId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_section_access_course" ON "section_access" ("courseId")`);

    await q.query(`ALTER TABLE "purchase" ADD COLUMN IF NOT EXISTS "sectionId" integer`);
    const fk = await q.query(`SELECT 1 FROM pg_constraint WHERE conname = 'FK_purchase_section'`);
    if (!fk.length) {
      await q.query(`ALTER TABLE "purchase" ADD CONSTRAINT "FK_purchase_section" FOREIGN KEY ("sectionId") REFERENCES "sections"("id")`);
    }
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_purchase_section" ON "purchase" ("sectionId")`);
    await q.query(`ALTER TABLE "purchase" DROP CONSTRAINT IF EXISTS "UQ_purchase_user_course"`);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_purchase_whole_course" ON "purchase" ("userId", "courseId") WHERE "sectionId" IS NULL`);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_purchase_user_section" ON "purchase" ("userId", "sectionId") WHERE "sectionId" IS NOT NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    const sectionPurchases = await q.query(`SELECT count(*)::int AS n FROM "purchase" WHERE "sectionId" IS NOT NULL`);
    if (sectionPurchases[0].n > 0) {
      throw new Error('Cannot revert: section purchases exist. Nothing was changed.');
    }
    await q.query(`DROP INDEX IF EXISTS "UQ_purchase_user_section"`);
    await q.query(`DROP INDEX IF EXISTS "UQ_purchase_whole_course"`);
    await q.query(`ALTER TABLE "purchase" ADD CONSTRAINT "UQ_purchase_user_course" UNIQUE ("userId", "courseId")`);
    await q.query(`DROP INDEX IF EXISTS "IDX_purchase_section"`);
    await q.query(`ALTER TABLE "purchase" DROP CONSTRAINT IF EXISTS "FK_purchase_section"`);
    await q.query(`ALTER TABLE "purchase" DROP COLUMN IF EXISTS "sectionId"`);
    await q.query(`DROP TABLE IF EXISTS "section_access"`);
    await q.query(`ALTER TABLE "enrollments" DROP COLUMN IF EXISTS "wholeCourseAccess"`);
    await q.query(`ALTER TABLE "courses" DROP COLUMN IF EXISTS "sellMode"`);
    await q.query(`ALTER TABLE "sections" DROP COLUMN IF EXISTS "discountPrice"`);
    await q.query(`ALTER TABLE "sections" DROP COLUMN IF EXISTS "price"`);
  }
}
