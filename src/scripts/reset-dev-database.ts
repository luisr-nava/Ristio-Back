import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { createInterface } from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import 'dotenv/config';
import { DataSource } from 'typeorm';

const DEVELOPMENT_DATABASE_NAME = 'ristio';
const CONFIRMATION_TEXT = 'RESET RISTIO DEV';
const TYPEORM_INTERNAL_TABLES = ['migrations', 'typeorm_metadata'];

type DatabaseIdentity = {
  database_name: string;
  server_address: string | null;
  server_port: number | null;
};

type TableName = {
  qualified_name: string;
};

function requireEnvironmentVariable(name: string): string {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new Error(`Falta la variable de entorno obligatoria ${name}.`);
  }

  return value;
}

function isLoopbackAddress(address: string): boolean {
  return address === '127.0.0.1' || address === '::1';
}

async function assertLocalDatabaseHost(host: string): Promise<void> {
  const normalizedHost = host.toLowerCase();

  if (normalizedHost !== 'localhost' && !isLoopbackAddress(normalizedHost)) {
    throw new Error(
      `DB_HOST debe ser localhost o una dirección loopback; se recibió "${host}".`,
    );
  }

  const addresses = await lookup(host, { all: true, verbatim: true });

  if (
    addresses.length === 0 ||
    !addresses.every(({ address }) => isLoopbackAddress(address))
  ) {
    throw new Error(
      `DB_HOST debe resolver exclusivamente a direcciones loopback; "${host}" no es seguro.`,
    );
  }
}

function parseDatabasePort(value: string): number {
  const port = Number(value);

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('DB_PORT debe ser un puerto válido de PostgreSQL.');
  }

  return port;
}

async function requestConfirmation(): Promise<void> {
  const readline = createInterface({ input, output });

  try {
    const answer = await readline.question(
      `\nEsta operación eliminará todos los datos de ${DEVELOPMENT_DATABASE_NAME}.\n` +
        `Escribí exactamente "${CONFIRMATION_TEXT}" para continuar: `,
    );

    if (answer !== CONFIRMATION_TEXT) {
      throw new Error('Confirmación inválida. No se modificó ningún dato.');
    }
  } finally {
    readline.close();
  }
}

async function main(): Promise<void> {
  if (process.env.NODE_ENV !== 'development') {
    throw new Error(
      'El reseteo solo puede ejecutarse con NODE_ENV=development.',
    );
  }

  const host = requireEnvironmentVariable('DB_HOST');
  const database = requireEnvironmentVariable('DB_NAME');

  if (database !== DEVELOPMENT_DATABASE_NAME) {
    throw new Error(
      `DB_NAME debe ser exactamente "${DEVELOPMENT_DATABASE_NAME}" para ejecutar el reseteo.`,
    );
  }

  await assertLocalDatabaseHost(host);

  const dataSource = new DataSource({
    type: 'postgres',
    host,
    port: parseDatabasePort(requireEnvironmentVariable('DB_PORT')),
    username: requireEnvironmentVariable('DB_USERNAME'),
    password: requireEnvironmentVariable('DB_PASSWORD'),
    database,
  });

  try {
    await dataSource.initialize();

    const [identity] = await dataSource.query<DatabaseIdentity[]>(`
      SELECT
        current_database() AS database_name,
        inet_server_addr()::text AS server_address,
        inet_server_port() AS server_port
    `);

    if (!identity || identity.database_name !== DEVELOPMENT_DATABASE_NAME) {
      throw new Error(
        'La base de datos conectada no es la base de desarrollo autorizada. No se modificó ningún dato.',
      );
    }

    if (identity.server_address === null || identity.server_port === null) {
      throw new Error(
        'No se pudo verificar el servidor PostgreSQL conectado. No se modificó ningún dato.',
      );
    }

    console.log(
      `Conexión validada: ${identity.database_name} en ${identity.server_address}:${identity.server_port}.`,
    );

    const tables = await dataSource.query<TableName[]>(
      `
        SELECT format('%I.%I', table_schema, table_name) AS qualified_name
        FROM information_schema.tables
        WHERE table_type = 'BASE TABLE'
          AND table_schema = current_schema()
          AND table_name <> ALL($1)
        ORDER BY table_name
      `,
      [TYPEORM_INTERNAL_TABLES],
    );

    await requestConfirmation();

    if (tables.length === 0) {
      console.log('No se encontraron tablas de aplicación para vaciar.');
      return;
    }

    const tableNames = tables
      .map(({ qualified_name }) => qualified_name)
      .join(', ');

    await dataSource.transaction(async (manager) => {
      await manager.query(
        `TRUNCATE TABLE ${tableNames} RESTART IDENTITY CASCADE`,
      );
    });

    console.log('Base de datos de desarrollo vaciada correctamente.');
  } finally {
    if (dataSource.isInitialized) {
      await dataSource.destroy();
    }
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`No se pudo resetear la base de datos: ${message}`);
  process.exitCode = 1;
});
