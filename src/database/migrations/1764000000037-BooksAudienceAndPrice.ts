import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * مكتبة الكتب، الجزء التاني: الكتاب بقى ليه جمهور وسعر.
 *
 * - `books."courseId"`: الكتاب بيبقى تابع لكورس واحد بيختاره المدرّس، واللي يقدر يشوفه هو اللي عنده اشتراك
 *   في الكورس ده (الاشتراك اللي جاي من شراء وحدة بيحسب كمان). الكتاب القديم اللي مالوش كورس (اللي اتضاف
 *   قبل التغيير ده) بيفضل ظاهر لكل الطلاب زي ما كان، لحد ما المدرّس يختارله كورس من صفحة "كتبي".
 * - `books."price"`: سعر الكتاب. فاضي = مجاني (مفيش شراء). السعر بيخص كل جمهور الكتاب، مش طالب واحد.
 * - `book_purchase`: طلب شراء كتاب، بنفس خطوات شراء الكورس (تحويل يدوي + صورة إيصال + موافقة المدرّس).
 *   جدول لوحده مش صف في `purchase`، لأن كل حاجة بتقرا `purchase` بتربطه بكورس (العمولة، التقارير،
 *   عدّاد التحويلات في لوحة الإدارة، منع تكرار الطلب، وتنضيف ملفات Cloudinary).
 * - نوع إشعار `book`، عشان إشعار الكتاب يفتح صفحة الكتاب مش صفحة كورس.
 *
 * مفيش عمود ولا صف قديم بيتغير أو بيتشال. كل أمر بيتنفذ تاني بأمان.
 */
export class BooksAudienceAndPrice1764000000037 implements MigrationInterface {
  name = 'BooksAudienceAndPrice1764000000037';

  public async up(q: QueryRunner): Promise<void> {
    // 1) الكتاب تابع لكورس. الكتاب اللي بيتحذف كورسه بيتحذف معاه (مفيش كتاب بجمهور ضايع).
    await q.query(`ALTER TABLE "books" ADD COLUMN IF NOT EXISTS "courseId" integer`);
    await q.query(`
      DO $$ BEGIN
        ALTER TABLE "books" ADD CONSTRAINT "FK_books_course"
          FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE;
      EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    `);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_books_course" ON "books" ("courseId")`);

    // 2) السعر. فاضي = مجاني
    await q.query(`ALTER TABLE "books" ADD COLUMN IF NOT EXISTS "price" integer`);

    // 3) طلب شراء الكتاب: نفس أعمدة طلب شراء الكورس، ونفس الأنواع (نفس الـ enums، مش نسخة جديدة منها)
    await q.query(`
      CREATE TABLE IF NOT EXISTS "book_purchase" (
        "id" SERIAL PRIMARY KEY,
        "status" "public"."purchase_status_enum" NOT NULL DEFAULT 'PENDING',
        "paymentMethod" "public"."purchase_paymentmethod_enum",
        "transactionId" character varying,
        "amount" integer NOT NULL,
        "thumbnail" character varying,
        "publicId" character varying,
        "proofHash" character varying(64),
        "submittedAt" timestamp,
        "suspicious" boolean NOT NULL DEFAULT false,
        "suspiciousReason" character varying(500),
        "rejectionReason" character varying(500),
        "reviewedById" integer,
        "paidAt" timestamp with time zone,
        "createdAt" timestamp NOT NULL DEFAULT now(),
        "updatedAt" timestamp NOT NULL DEFAULT now(),
        "bookId" integer NOT NULL,
        "userId" integer,
        CONSTRAINT "FK_book_purchase_book" FOREIGN KEY ("bookId") REFERENCES "books"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_book_purchase_user" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE SET NULL
      )
    `);
    // طلب واحد لكل طالب وكتاب
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_book_purchase_book_user" ON "book_purchase" ("bookId", "userId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_book_purchase_user" ON "book_purchase" ("userId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_book_purchase_status" ON "book_purchase" ("status")`);
    // العمولة بتعد بالشهر اللي اتدفع فيه، ورقم العملية وصورة الإيصال بيمنعوا التكرار
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_book_purchase_paidAt" ON "book_purchase" ("paidAt")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_book_purchase_transactionId" ON "book_purchase" ("transactionId")`);
    await q.query(`CREATE INDEX IF NOT EXISTS "IDX_book_purchase_proofHash" ON "book_purchase" ("proofHash")`);

    // 4) إشعار الكتاب
    await q.query(`ALTER TYPE "public"."notification_entity_type_enum" ADD VALUE IF NOT EXISTS 'book'`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE IF EXISTS "book_purchase"`);
    await q.query(`DROP INDEX IF EXISTS "IDX_books_course"`);
    await q.query(`ALTER TABLE "books" DROP CONSTRAINT IF EXISTS "FK_books_course"`);
    await q.query(`ALTER TABLE "books" DROP COLUMN IF EXISTS "courseId"`);
    await q.query(`ALTER TABLE "books" DROP COLUMN IF EXISTS "price"`);
    // القيمة اللي اتضافت للنوع ما بتتشالش: PostgreSQL مش بيقدر يرجعها
  }
}
