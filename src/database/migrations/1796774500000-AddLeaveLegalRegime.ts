import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddLeaveLegalRegime1796774500000 implements MigrationInterface {
  name = 'AddLeaveLegalRegime1796774500000';
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "legal_regime" varchar(20) NOT NULL DEFAULT 'AGREEMENT'`);
  }
  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "leave_requests" DROP COLUMN IF EXISTS "legal_regime"`);
  }
}
