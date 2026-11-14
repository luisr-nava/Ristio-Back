import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddGuestIdempotencyKeys1794355200000 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TYPE "public"."guest_idempotency_operation_enum" AS ENUM ('SESSION', 'ORDER')`,
    );
    await queryRunner.query(
      `CREATE TABLE "guest_idempotency_key" ("id" uuid NOT NULL DEFAULT uuid_generate_v4(), "operation" "public"."guest_idempotency_operation_enum" NOT NULL, "restaurantId" uuid NOT NULL, "scopeId" uuid NOT NULL, "keyHash" character varying(64) NOT NULL, "payloadHash" character varying(64) NOT NULL, "resourceId" uuid NOT NULL, "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "PK_guest_idempotency_key" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_guest_idempotency_key_scope" ON "guest_idempotency_key" ("operation", "restaurantId", "scopeId", "keyHash")`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_guest_idempotency_key_expires_at" ON "guest_idempotency_key" ("expiresAt")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "guest_idempotency_key"`);
    await queryRunner.query(
      `DROP TYPE "public"."guest_idempotency_operation_enum"`,
    );
  }
}
