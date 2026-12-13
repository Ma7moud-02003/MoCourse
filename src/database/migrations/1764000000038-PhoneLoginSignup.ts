import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * تسجيل الطالب برقم موبايله: الرقم بقى هو الدخول.
 *
 * - `users."email"` بقى اختياري: الطالب بيسجل بالاسم الرباعي ورقمه ورقم ولي الأمر وكلمة سر، والإيميل
 *   اختياري (للاسترجاع بس). القيد `unique` القديم بيفضل زي ما هو، وقيمته الفاضية (NULL) مش بتتعارض معاه.
 * - `users."phone"` بقى لازم يكون واحد لكل حساب، لأنه هو اللي بيدخل بيه. الأرقام القديمة كانت بيانات
 *   تواصل بس ومش مضمون إنها متكررة، فقبل ما نعمل الفهرس: لو رقم متكرر بين أكتر من حساب، الحساب الأقدم
 *   بيحتفظ بيه والباقي بيتفضى له (العمود فاضي، مش الحساب اللي بيتشال).
 *
 * مفيش عمود بيتشال ولا نوع بيتغير، وكل أمر بيتنفذ تاني بأمان.
 */
export class PhoneLoginSignup1764000000038 implements MigrationInterface {
  name = 'PhoneLoginSignup1764000000038';

  public async up(q: QueryRunner): Promise<void> {
    // 1) الإيميل اختياري
    await q.query(`ALTER TABLE "users" ALTER COLUMN "email" DROP NOT NULL`);

    // 2) رقم واحد لكل حساب: الأقدم بيحتفظ بالرقم المتكرر، والباقي بيتفضى (مش بيتشال)
    await q.query(`
      UPDATE "users" u SET "phone" = NULL
      WHERE u."phone" IS NOT NULL
        AND u.id NOT IN (
          SELECT MIN(x.id) FROM "users" x WHERE x."phone" IS NOT NULL GROUP BY x."phone"
        )
    `);
    await q.query(`CREATE UNIQUE INDEX IF NOT EXISTS "UQ_users_phone" ON "users" ("phone") WHERE "phone" IS NOT NULL`);
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP INDEX IF EXISTS "UQ_users_phone"`);
    // الإيميل ما بيرجعش NOT NULL: حسابات اتفتحت من غير إيميل، وإرجاع القيد كان هيفشل.
  }
}
