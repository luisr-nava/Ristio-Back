import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddReservationLocations1768262400000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE IF NOT EXISTS "reservation_locations" ("reservationId" uuid NOT NULL, "serviceLocationId" uuid NOT NULL, CONSTRAINT "PK_reservation_locations" PRIMARY KEY ("reservationId", "serviceLocationId"), CONSTRAINT "FK_reservation_locations_reservation" FOREIGN KEY ("reservationId") REFERENCES "reservation"("id") ON DELETE NO ACTION ON UPDATE NO ACTION, CONSTRAINT "FK_reservation_locations_service_location" FOREIGN KEY ("serviceLocationId") REFERENCES "service_location"("id") ON DELETE NO ACTION ON UPDATE NO ACTION)`,
    );
    await queryRunner.query(
      `INSERT INTO "reservation_locations" ("reservationId", "serviceLocationId") SELECT "id", "serviceLocationId" FROM "reservation" ON CONFLICT ("reservationId", "serviceLocationId") DO NOTHING`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "IDX_reservation_locations_service_location_reservation" ON "reservation_locations" ("serviceLocationId", "reservationId")`,
    );
  }

  public async down(): Promise<void> {
    throw new Error(
      'La migración no puede revertirse de forma segura porque podría descartar asignaciones de mesas de reservas existentes.',
    );
  }
}
