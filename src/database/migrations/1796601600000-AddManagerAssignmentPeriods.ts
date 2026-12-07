import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddManagerAssignmentPeriods1796601600000 implements MigrationInterface {
  name = 'AddManagerAssignmentPeriods1796601600000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "area_managers"
        ADD COLUMN IF NOT EXISTS "assignment_start_date" date,
        ADD COLUMN IF NOT EXISTS "assignment_end_date" date
    `);
    await queryRunner.query(`
      ALTER TABLE "regional_managers"
        ADD COLUMN IF NOT EXISTS "assignment_start_date" date,
        ADD COLUMN IF NOT EXISTS "assignment_end_date" date
    `);
    await queryRunner.query(`
      UPDATE "area_managers"
         SET "assignment_start_date" = COALESCE("assignment_start_date", "created_at"::date),
             "assignment_end_date" = CASE
               WHEN "is_active" = false THEN COALESCE("assignment_end_date", "updated_at"::date, CURRENT_DATE)
               ELSE NULL
             END
    `);
    await queryRunner.query(`
      UPDATE "regional_managers"
         SET "assignment_start_date" = COALESCE("assignment_start_date", "created_at"::date),
             "assignment_end_date" = CASE
               WHEN "is_active" = false THEN COALESCE("assignment_end_date", "updated_at"::date, CURRENT_DATE)
               ELSE NULL
             END
    `);
    await queryRunner.query(`
      ALTER TABLE "area_managers"
        ALTER COLUMN "assignment_start_date" SET NOT NULL
    `);
    await queryRunner.query(`
      ALTER TABLE "regional_managers"
        ALTER COLUMN "assignment_start_date" SET NOT NULL
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "regional_managers" DROP COLUMN IF EXISTS "assignment_end_date", DROP COLUMN IF EXISTS "assignment_start_date"`,
    );
    await queryRunner.query(
      `ALTER TABLE "area_managers" DROP COLUMN IF EXISTS "assignment_end_date", DROP COLUMN IF EXISTS "assignment_start_date"`,
    );
  }
}
