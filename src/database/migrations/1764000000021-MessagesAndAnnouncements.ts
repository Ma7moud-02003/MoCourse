import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Messages between a student and his teacher, and the admin's announcements to teachers, plus the
 * sender's role on complaints and suggestions (they are open to students now).
 *
 * Everything here only ADDS: three new tables, one new column on feedback_messages, and two new
 * values on the notifications enum. No table, column, row or index is dropped or renamed, and no
 * existing row is rewritten (the new column starts as 'teacher' for the messages already there).
 * Running it twice is harmless (IF NOT EXISTS everywhere).
 */
export class MessagesAndAnnouncements1764000000021 implements MigrationInterface {
  name = 'MessagesAndAnnouncements1764000000021';

  public async up(queryRunner: QueryRunner): Promise<void> {
    // the two new kinds of notification a teacher can get
    await queryRunner.query(`ALTER TYPE "public"."notification_entity_type_enum" ADD VALUE IF NOT EXISTS 'message'`);
    await queryRunner.query(
      `ALTER TYPE "public"."notification_entity_type_enum" ADD VALUE IF NOT EXISTS 'announcement'`,
    );

    // one conversation per student and teacher pair
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "conversations" (
      "id" SERIAL NOT NULL,
      "studentId" integer NOT NULL,
      "teacherId" integer NOT NULL,
      "lastMessageAt" TIMESTAMP,
      "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
      CONSTRAINT "PK_conversations" PRIMARY KEY ("id"),
      CONSTRAINT "UQ_conversations_student_teacher" UNIQUE ("studentId", "teacherId")
    )`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_conversations_student" ON "conversations" ("studentId")`);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS "IDX_conversations_teacher" ON "conversations" ("teacherId")`);

    // the lines of those conversations (text only)
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "messages" (
      "id" SERIAL NOT NULL,
      "conversationId" integer NOT NULL,
      "senderId" integer NOT NULL,
      "body" text NOT NULL,
      "readAt" TIMESTAMP,
      "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
      CONSTRAINT "PK_messages" PRIMARY KEY ("id")
    )`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_messages_conversation" ON "messages" ("conversationId")`,
    );

    // what an admin sent to the teachers, and to how many of them
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "announcements" (
      "id" SERIAL NOT NULL,
      "title" character varying(150) NOT NULL,
      "body" text NOT NULL,
      "audience" character varying(10) NOT NULL DEFAULT 'all',
      "teacherId" integer,
      "recipients" integer NOT NULL DEFAULT 0,
      "sentById" integer NOT NULL,
      "createdAt" TIMESTAMP NOT NULL DEFAULT now(),
      CONSTRAINT "PK_announcements" PRIMARY KEY ("id")
    )`);

    // complaints and suggestions: who sent it (teachers keep 'teacher', the value they already are)
    await queryRunner.query(
      `ALTER TABLE "feedback_messages" ADD COLUMN IF NOT EXISTS "senderRole" character varying(10) NOT NULL DEFAULT 'teacher'`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // removes only what up() added; the two enum values stay, because PostgreSQL cannot take one back
    await queryRunner.query(`DROP TABLE IF EXISTS "announcements"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "messages"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "conversations"`);
    await queryRunner.query(`ALTER TABLE "feedback_messages" DROP COLUMN IF EXISTS "senderRole"`);
  }
}
