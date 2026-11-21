import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddDestructiveActionOtps1794787200000
  implements MigrationInterface
{
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$ BEGIN
        CREATE TYPE "destructive_action_otps_action_enum" AS ENUM (
          'RESET_RESTAURANT_DATA',
          'DELETE_ACCOUNT'
        );
      EXCEPTION
        WHEN duplicate_object THEN null;
      END $$;
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "destructive_action_otps" (
        "id" uuid NOT NULL DEFAULT uuid_generate_v4(),
        "ownerId" uuid NOT NULL,
        "action" "destructive_action_otps_action_enum" NOT NULL,
        "codeHash" character varying(64) NOT NULL,
        "generatedAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL,
        "deliveredAt" TIMESTAMP WITH TIME ZONE,
        "deliveryFailedAt" TIMESTAMP WITH TIME ZONE,
        "invalidatedAt" TIMESTAMP WITH TIME ZONE,
        "usedAt" TIMESTAMP WITH TIME ZONE,
        "blockedAt" TIMESTAMP WITH TIME ZONE,
        "failedAttempts" integer NOT NULL DEFAULT 0,
        "createdAt" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(),
        CONSTRAINT "PK_destructive_action_otps" PRIMARY KEY ("id"),
        CONSTRAINT "FK_destructive_action_otps_owner" FOREIGN KEY ("ownerId") REFERENCES "user"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_destructive_action_otp_owner_action_generated"
      ON "destructive_action_otps" ("ownerId", "action", "generatedAt")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      'DROP INDEX IF EXISTS "IDX_destructive_action_otp_owner_action_generated"',
    );
    await queryRunner.query('DROP TABLE IF EXISTS "destructive_action_otps"');
    await queryRunner.query(
      'DROP TYPE IF EXISTS "destructive_action_otps_action_enum"',
    );
  }
}
