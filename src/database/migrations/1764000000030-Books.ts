import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * مكتبة الكتب: one new table, `books`. A teacher puts a PDF (and an optional cover) in the library and every
 * logged-in student can read it. Free: no price column, no purchase.
 *
 * - `pdfPublicId` is unique: one file belongs to one book, so nobody can attach another teacher's file and
 *   delete it later by deleting his own book.
 * - Deleting the teacher deletes his books (the files at Cloudinary are removed by the app when a book is deleted).
 *
 * No existing table, column or row is changed. Every statement is safe to run twice.
 */
export class Books1764000000030 implements MigrationInterface {
  name = 'Books1764000000030';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`
      CREATE TABLE IF NOT EXISTS "books" (
        "id" SERIAL PRIMARY KEY,
        "teacherId" integer NOT NULL,
        "title" character varying(150) NOT NULL,
        "description" character varying(1000),
        "coverUrl" character varying,
        "coverPublicId" character varying,
        "pdfUrl" character varying NOT NULL,
        "pdfPublicId" character varying(300) NOT NULL,
        "pdfBytes" integer NOT NULL DEFAULT 0,
        "createdAt" timestamp NOT NULL DEFAULT now(),
        "updatedAt" timestamp NOT NULL DEFAULT now(),
        CONSTRAINT "FK_books_teacher" FOREIGN KEY ("teacherId") REFERENCES "users"("id") ON DELETE CASCADE
      )
    `);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_books_teacher" ON "books" ("teacherId")`);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_books_pdf_public_id" ON "books" ("pdfPublicId")`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "books"`);
  }
}
