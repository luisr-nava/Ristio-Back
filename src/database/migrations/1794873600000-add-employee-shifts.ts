import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddEmployeeShifts1794873600000 implements MigrationInterface {
  name = 'AddEmployeeShifts1794873600000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "employee" ADD "shifts" jsonb NOT NULL DEFAULT '[]'::jsonb`,
    );
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "employee" DROP COLUMN "shifts"`);
  }
}
