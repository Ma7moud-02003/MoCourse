import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Teacher assistants.
 * - new role value "assistant"
 * - table teacher_assistants (one assistant works for one teacher)
 * - purchase."reviewedById": who accepted or rejected the transfer (teacher or assistant)
 * Running it twice is harmless (IF NOT EXISTS).
 */
export class TeacherAssistants1764000000012 implements MigrationInterface {
  name = 'TeacherAssistants1764000000012';
  // ALTER TYPE ... ADD VALUE cannot run inside a transaction block on older PostgreSQL versions
  transaction = false as const;

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TYPE "public"."users_role_enum" ADD VALUE IF NOT EXISTS 'assistant'`);
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "teacher_assistants" (
      "id" SERIAL NOT NULL,
      "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
      "teacherId" integer,
      "assistantId" integer,
      CONSTRAINT "PK_teacher_assistants" PRIMARY KEY ("id"),
      CONSTRAINT "UQ_teacher_assistants_assistant" UNIQUE ("assistantId"),
      CONSTRAINT "FK_teacher_assistants_teacher" FOREIGN KEY ("teacherId") REFERENCES "users"("id") ON DELETE CASCADE,
      CONSTRAINT "FK_teacher_assistants_assistant" FOREIGN KEY ("assistantId") REFERENCES "users"("id") ON DELETE CASCADE
    )`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_teacher_assistants_teacher" ON "teacher_assistants" ("teacherId")`);
    await queryRunner.query(`ALTER TABLE "purchase" ADD COLUMN IF NOT EXISTS "reviewedById" integer`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "purchase" DROP COLUMN IF EXISTS "reviewedById"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "teacher_assistants"`);
    // the enum value "assistant" stays: PostgreSQL cannot drop one value from an enum
  }
}
