import { ConfigService } from '@nestjs/config';
import { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { AddReservationOperationalStatuses1768089600000 } from '../database/migrations/1768089600000-add-reservation-operational-statuses.js';
import { AddReservationAvailabilityIndex1768176000000 } from '../database/migrations/1768176000000-add-reservation-availability-index.js';
import { AddReservationLocations1768262400000 } from '../database/migrations/1768262400000-add-reservation-locations.js';
import { AddGuestIdempotencyKeys1794355200000 } from '../database/migrations/1794355200000-add-guest-idempotency-keys.js';
import { AddOrderFulfilledAt1794700800000 } from '../database/migrations/1794700800000-add-order-fulfilled-at.js';
import { AddDestructiveActionOtps1794787200000 } from '../database/migrations/1794787200000-add-destructive-action-otps.js';
import { AddEmployeeShifts1794873600000 } from '../database/migrations/1794873600000-add-employee-shifts.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

export const typeORMConfig = (
  configService: ConfigService,
): TypeOrmModuleOptions => {
  const nodeEnv = configService.get<string>('NODE_ENV');
  const dbHost = configService.get<string>('DB_HOST')?.trim().toLowerCase();
  const database = configService.get<string>('DB_NAME')?.trim();
  const isLocalDatabaseHost =
    dbHost === 'localhost' ||
    dbHost === '127.0.0.1' ||
    dbHost === '::1' ||
    dbHost === '[::1]';
  const shouldRunLocalDevelopmentMigrations =
    nodeEnv === 'development' && database === 'ristio' && isLocalDatabaseHost;

  return {
    type: 'postgres',
    host: configService.get('DB_HOST'),
    port: parseInt(configService.get<string>('DB_PORT')!, 10) || 5432,
    username: configService.get<string>('DB_USERNAME') || 'postgres',
    password: configService.get<string>('DB_PASSWORD') || 'postgres',
    database: configService.get<string>('DB_NAME') || 'authdb',

    entities: [join(__dirname, '..', '**', '*.entity.{ts,js}')],
    subscribers: [join(__dirname, '..', '**', '*.subscriber.{ts,js}')],

    migrations: [
      AddReservationOperationalStatuses1768089600000,
      AddReservationAvailabilityIndex1768176000000,
      AddReservationLocations1768262400000,
      AddGuestIdempotencyKeys1794355200000,
      AddOrderFulfilledAt1794700800000,
      AddDestructiveActionOtps1794787200000,
      AddEmployeeShifts1794873600000,
    ],

    synchronize: false,

    migrationsRun: shouldRunLocalDevelopmentMigrations,
    migrationsTransactionMode: 'each',

    retryAttempts: 5,
    retryDelay: 3000,
    autoLoadEntities: true,

    logging: nodeEnv !== 'production' ? ['migration'] : ['error'],
  };
};
