import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The course level changes from beginner / intermediate / advanced to school grades
 * (prep_1..prep_3, secondary_1..secondary_3).
 * There is no honest way to turn "intermediate" into a grade, so old courses keep no level (null)
 * and the teacher picks the grade when he edits the course. The column can now be empty and has no default.
 */
export class CourseLevelToSchoolGrades1764000000014 implements MigrationInterface {
  name = 'CourseLevelToSchoolGrades1764000000014';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "courses" ALTER COLUMN "level" DROP DEFAULT`);
    await queryRunner.query(`ALTER TABLE "courses" ALTER COLUMN "level" DROP NOT NULL`);
    await queryRunner.query(`ALTER TYPE "public"."courses_level_enum" RENAME TO "courses_level_enum_old"`);
    await queryRunner.query(
      `CREATE TYPE "public"."courses_level_enum" AS ENUM('prep_1', 'prep_2', 'prep_3', 'secondary_1', 'secondary_2', 'secondary_3')`,
    );
    await queryRunner.query(
      `ALTER TABLE "courses" ALTER COLUMN "level" TYPE "public"."courses_level_enum" USING NULL`,
    );
    await queryRunner.query(`DROP TYPE "public"."courses_level_enum_old"`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TYPE "public"."courses_level_enum" RENAME TO "courses_level_enum_new"`);
    await queryRunner.query(`CREATE TYPE "public"."courses_level_enum" AS ENUM('beginner', 'intermediate', 'advanced')`);
    await queryRunner.query(
      `ALTER TABLE "courses" ALTER COLUMN "level" TYPE "public"."courses_level_enum" USING 'intermediate'`,
    );
    await queryRunner.query(`ALTER TABLE "courses" ALTER COLUMN "level" SET DEFAULT 'intermediate'`);
    await queryRunner.query(`ALTER TABLE "courses" ALTER COLUMN "level" SET NOT NULL`);
    await queryRunner.query(`DROP TYPE "public"."courses_level_enum_new"`);
  }
}
