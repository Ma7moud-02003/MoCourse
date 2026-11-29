import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * An assistant is a normal student with a row in teacher_assistants; his role stays "student".
 * Any account that the first version switched to role "assistant" goes back to "student".
 * The enum value stays (PostgreSQL cannot drop one value). Running it twice is harmless.
 */
export class AssistantsStayStudents1764000000013 implements MigrationInterface {
  name = 'AssistantsStayStudents1764000000013';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`UPDATE "users" SET "role" = 'student' WHERE "role" = 'assistant'`);
  }

  public async down(): Promise<void> {
    // nothing to undo: the old role switch is not restored
  }
}
