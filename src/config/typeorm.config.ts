import { ConfigService } from '@nestjs/config';
import { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

export const typeORMConfig = (
  configService: ConfigService,
): TypeOrmModuleOptions => {
  const nodeEnv = configService.get<string>('NODE_ENV') ?? 'development';

  return {
    type: 'postgres',
    host: configService.get('DB_HOST'),
    port: parseInt(configService.get<string>('DB_PORT')!, 10) || 5432,
    username: configService.get<string>('DB_USERNAME') || 'postgres',
    password: configService.get<string>('DB_PASSWORD') || 'postgres',
    database: configService.get<string>('DB_NAME') || 'authdb',

    entities: [join(__dirname, '..', '**', '*.entity.{ts,js}')],
    subscribers: [join(__dirname, '..', '**', '*.subscriber.{ts,js}')],

    migrations: [join(__dirname, '..', 'database', 'migrations', '*.{ts,js}')],

    synchronize: true,

    migrationsRun: false,

    retryAttempts: 5,
    retryDelay: 3000,
    autoLoadEntities: true,

    logging: nodeEnv !== 'production' ? ['migration'] : ['error'],
  };
};
