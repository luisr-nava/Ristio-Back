import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { Logger, ValidationPipe } from '@nestjs/common';
import * as bodyParser from 'body-parser';
import cookieParser from 'cookie-parser';
import { envs } from './config/envs.js';
async function bootstrap() {
  const logger = new Logger('Ristio - Running');

  const app = await NestFactory.create(AppModule, {
    logger: ['error', 'verbose'],
    bodyParser: false,
  });
  app.setGlobalPrefix('api/v1');

  app.use(bodyParser.json());
  app.use(bodyParser.urlencoded({ extended: true }));
  app.use(cookieParser());
  const allowedOrigins = [
    envs.frontendUrl || 'http://localhost:3000',
    'http://localhost:3001',
    'http://localhost:300',
    'http://localhost:5173', // Vite default
  ].filter((origin): origin is string => origin !== undefined);

  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (!origin) return callback(null, true);

      if (allowedOrigins.indexOf(origin) !== -1) {
        callback(null, true);
      } else {
        logger.warn(`🚫 Origen bloqueado por CORS: ${origin}`);
        callback(new Error('No permitido por CORS'));
      }
    },
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
    preflightContinue: false,
    optionsSuccessStatus: 204,
    credentials: true,
    maxAge: 3600,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // Log every request that ends in 4xx/5xx at the middleware level
  app.use((req: any, res: any, next: any) => {
    res.on('finish', () => {
      if (res.statusCode >= 400) {
        logger.warn(`[${req.method}] ${req.url} → ${res.statusCode}`);
      }
    });
    next();
  });

  try {
    // await seedRunner.run();
    await app.listen(envs.port);
    logger.verbose(`Server running in port ${envs.port}`);
  } catch (error) {
    if (error instanceof Error) {
      logger.error(`❌ El puerto ${envs.port} ya está en uso!`);
    } else {
      logger.error('❌ Error inesperado:', error);
    }
    process.exit(1);
  }
}
await bootstrap();
