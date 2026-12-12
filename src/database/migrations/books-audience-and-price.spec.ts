import { BooksAudienceAndPrice1764000000037 } from './1764000000037-BooksAudienceAndPrice';

const runnerFor = () => {
  const calls: string[] = [];
  const query = jest.fn(async (sql: string) => {
    calls.push(sql);
    return [];
  });
  return { queryRunner: { query } as any, calls };
};

describe('BooksAudienceAndPrice migration', () => {
  const m = new BooksAudienceAndPrice1764000000037();

  it('adds the course and the price to books, and the book purchase table', async () => {
    const { queryRunner, calls } = runnerFor();
    await m.up(queryRunner);
    const all = calls.join('\n');
    expect(all).toContain('ALTER TABLE "books" ADD COLUMN IF NOT EXISTS "courseId" integer');
    expect(all).toContain('FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE');
    expect(all).toContain('ALTER TABLE "books" ADD COLUMN IF NOT EXISTS "price" integer');
    expect(all).toContain('CREATE TABLE IF NOT EXISTS "book_purchase"');
    expect(all).toContain('"bookId" integer NOT NULL');
    expect(all).toContain('FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL');
    expect(all).toContain('ALTER TYPE "public"."notification_entity_type_enum" ADD VALUE IF NOT EXISTS \'book\'');
  });

  it('keeps one request per student and book, and reuses the purchase enums instead of copying them', async () => {
    const { queryRunner, calls } = runnerFor();
    await m.up(queryRunner);
    const all = calls.join('\n');
    expect(all).toContain('CREATE UNIQUE INDEX IF NOT EXISTS "UQ_book_purchase_book_user" ON "book_purchase" ("bookId", "userId")');
    // the same status and payment-method types the course transfers use
    expect(all).toContain('"status" "public"."purchase_status_enum" NOT NULL DEFAULT \'PENDING\'');
    expect(all).toContain('"paymentMethod" "public"."purchase_paymentmethod_enum"');
    // the month the money arrived is what the commission counts
    expect(all).toContain('"paidAt" timestamp with time zone');
  });

  it('never changes an existing row: only new columns, a new table and a new enum value', async () => {
    const { queryRunner, calls } = runnerFor();
    await m.up(queryRunner);
    const all = calls.join('\n').toUpperCase();
    expect(all).not.toContain('DROP ');
    // the foreign keys say ON DELETE CASCADE, but no row is ever deleted or changed
    expect(all).not.toContain('DELETE FROM');
    expect(all).not.toContain('UPDATE ');
    // every statement can run twice
    for (const sql of calls) {
      if (sql.startsWith('CREATE')) expect(sql).toContain('IF NOT EXISTS');
      if (sql.includes('ADD COLUMN')) expect(sql).toContain('IF NOT EXISTS');
    }
  });

  it('drops only what it added when it is reverted', async () => {
    const { queryRunner, calls } = runnerFor();
    await m.down(queryRunner);
    const all = calls.join('\n');
    expect(all).toContain('DROP TABLE IF EXISTS "book_purchase"');
    expect(all).toContain('DROP COLUMN IF EXISTS "courseId"');
    expect(all).toContain('DROP COLUMN IF EXISTS "price"');
    // PostgreSQL cannot take an enum value back
    expect(all).not.toContain('notification_entity_type_enum');
  });
});
