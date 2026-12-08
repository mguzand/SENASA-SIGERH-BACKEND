import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateTeleworkRequests1796688000000 implements MigrationInterface {
  name = 'CreateTeleworkRequests1796688000000';
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "telework_requests" (
      "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
      "employee_id" uuid NOT NULL,
      "area_id" uuid NOT NULL,
      "regional_id" uuid,
      "start_date" date NOT NULL,
      "end_date" date NOT NULL,
      "reason" text NOT NULL,
      "support_file_path" text,
      "support_original_name" varchar(150),
      "support_mime_type" varchar(100),
      "stage" varchar(20) NOT NULL DEFAULT 'BOSS_REVIEW',
      "status" varchar(20) NOT NULL DEFAULT 'PENDING',
      "boss_employee_id" uuid,
      "boss_status" varchar(20) NOT NULL DEFAULT 'PENDING',
      "boss_observation" text,
      "boss_reviewed_at" timestamp,
      "hr_employee_id" uuid,
      "hr_status" varchar(20) NOT NULL DEFAULT 'PENDING',
      "hr_observation" text,
      "hr_reviewed_at" timestamp,
      "created_at" timestamp NOT NULL DEFAULT now(),
      "updated_at" timestamp NOT NULL DEFAULT now(),
      CONSTRAINT "PK_telework_requests" PRIMARY KEY ("id"),
      CONSTRAINT "FK_telework_employee" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT,
      CONSTRAINT "FK_telework_boss" FOREIGN KEY ("boss_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL,
      CONSTRAINT "FK_telework_hr" FOREIGN KEY ("hr_employee_id") REFERENCES "employees"("id") ON DELETE SET NULL,
      CONSTRAINT "CHK_telework_dates" CHECK ("end_date" >= "start_date")
    )`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_telework_employee_dates" ON "telework_requests" ("employee_id", "start_date", "end_date")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_telework_stage" ON "telework_requests" ("stage", "status")`,
    );
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "telework_reports" (
      "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
      "request_id" uuid NOT NULL,
      "week_start" date NOT NULL,
      "week_end" date NOT NULL,
      "subject" text,
      "file_path" text,
      "original_name" varchar(150),
      "mime_type" varchar(100),
      "submitted_at" timestamp,
      "created_at" timestamp NOT NULL DEFAULT now(),
      "updated_at" timestamp NOT NULL DEFAULT now(),
      CONSTRAINT "PK_telework_reports" PRIMARY KEY ("id"),
      CONSTRAINT "UQ_telework_report_week" UNIQUE ("request_id", "week_start", "week_end"),
      CONSTRAINT "FK_telework_report_request" FOREIGN KEY ("request_id") REFERENCES "telework_requests"("id") ON DELETE CASCADE
    )`);
    await queryRunner.query(`CREATE TABLE IF NOT EXISTS "telework_report_upload_links" (
      "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
      "report_id" uuid NOT NULL,
      "token_hash" varchar(64) NOT NULL,
      "expires_at" timestamp NOT NULL,
      "used_at" timestamp,
      "created_at" timestamp NOT NULL DEFAULT now(),
      CONSTRAINT "PK_telework_report_upload_links" PRIMARY KEY ("id"),
      CONSTRAINT "UQ_telework_report_upload_token" UNIQUE ("token_hash"),
      CONSTRAINT "FK_telework_upload_report" FOREIGN KEY ("report_id") REFERENCES "telework_reports"("id") ON DELETE CASCADE
    )`);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_telework_report_request" ON "telework_reports" ("request_id", "week_start")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_telework_upload_report" ON "telework_report_upload_links" ("report_id", "created_at")`,
    );
    await queryRunner.query(`
      INSERT INTO "components" ("description", "orden", "visible", "system_id")
      SELECT 'Teletrabajo', COALESCE(MAX(component."orden"), 0) + 1, true, system."id"
        FROM "systems" system
        LEFT JOIN "components" component ON component."system_id" = system."id"
       WHERE system."id" = '6816a2e5-085a-4d96-8a36-a8546d886051'
         AND NOT EXISTS (
           SELECT 1 FROM "components" existing
            WHERE existing."system_id" = system."id"
              AND LOWER(existing."description") = 'teletrabajo'
         )
       GROUP BY system."id"
    `);
  }
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TABLE IF EXISTS "telework_report_upload_links"`,
    );
    await queryRunner.query(`DROP TABLE IF EXISTS "telework_reports"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "telework_requests"`);
    await queryRunner.query(`
      DELETE FROM "roles_user"
       WHERE "component_id" IN (
         SELECT "components_id" FROM "components"
          WHERE LOWER("description") = 'teletrabajo'
       )
    `);
    await queryRunner.query(
      `DELETE FROM "components" WHERE LOWER("description") = 'teletrabajo'`,
    );
  }
}
