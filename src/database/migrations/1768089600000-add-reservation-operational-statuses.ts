import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddReservationOperationalStatuses1768089600000 implements MigrationInterface {
  public transaction = false;

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TYPE "public"."reservation_status_enum" ADD VALUE IF NOT EXISTS 'PENDING'`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."reservation_status_enum" ADD VALUE IF NOT EXISTS 'SEATED'`,
    );
    await queryRunner.query(
      `ALTER TYPE "public"."reservation_status_enum" ADD VALUE IF NOT EXISTS 'NO_SHOW'`,
    );
  }

  public async down(): Promise<void> {
    throw new Error(
      'La migración no puede revertirse de forma segura porque podría descartar estados de reservas existentes.',
    );
  }
}
