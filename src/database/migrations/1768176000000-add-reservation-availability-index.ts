import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddReservationAvailabilityIndex1768176000000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_reservation_availability" ON "reservation" ("restaurantId", "serviceLocationId", "startAt", "endAt") WHERE "deletedAt" IS NULL AND "status" IN ('PENDING', 'CONFIRMED', 'SEATED')`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX IF EXISTS "public"."IDX_reservation_availability"`,
    );
  }
}
