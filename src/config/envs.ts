import { Logger } from '@nestjs/common';
import 'dotenv/config';
import Joi from 'joi';
interface EnvVars {
  PORT: number;
  DB_HOST: string;
  DB_PORT: number;
  DB_USERNAME: string;
  DB_PASSWORD: string;
  DB_NAME: string;
  JWT_SECRET: string;
  GOOGLE_CLIENT_ID: string;
  EMAIL_VERIFICATION_CODE_SECRET: string;
  BREVO_API_KEY: string;
  BREVO_SENDER_EMAIL: string;
  BREVO_SENDER_NAME: string;

  FRONTEND_URL: string;
  NODE_ENV?: string;

  CLOUDINARY_CLOUD_NAME: string;
  CLOUDINARY_API_KEY: string;
  CLOUDINARY_API_SECRET: string;
}

const log = new Logger('EnvVars - ');
const envVarsSchema = Joi
  .object({
    PORT: Joi.number().port().required(),
    DB_HOST: Joi.string().hostname().required(),
    DB_PORT: Joi.number().port().required(),
    DB_USERNAME: Joi.string().min(1).required(),
    DB_PASSWORD: Joi.string().min(8).required(),
    DB_NAME: Joi.string().min(3).max(63).required(),
    JWT_SECRET: Joi.string().min(32).required().messages({
      'string.min':
        'JWT_SECRET debe tener al menos 32 caracteres para ser seguro',
    }),
    GOOGLE_CLIENT_ID: Joi.string().trim().required(),
    EMAIL_VERIFICATION_CODE_SECRET: Joi.string().min(32).required(),
    BREVO_API_KEY: Joi.string().trim().required(),
    BREVO_SENDER_EMAIL: Joi.string().email().required(),
    BREVO_SENDER_NAME: Joi.string().trim().min(1).max(100).required(),

    FRONTEND_URL: Joi.string().uri().required(),
    NODE_ENV: Joi
      .string()
      .valid('development', 'production', 'test')
      .optional(),

    CLOUDINARY_CLOUD_NAME: Joi.string().min(3).max(63).required(),
    CLOUDINARY_API_KEY: Joi.string().min(3).max(63).required(),
    CLOUDINARY_API_SECRET: Joi.string().min(3).max(63).required(),
  })
  .unknown(true);

const { error, value } = envVarsSchema.validate(process.env);
if (error) {
  log.error(`Config validation error: ${error.message}`);
  throw new Error(`Config validation error: ${error.message}`);
}

const envVars: EnvVars = value;

export const envs = {
  port: envVars.PORT,
  dbHost: envVars.DB_HOST,
  dbPort: envVars.DB_PORT,
  dbUsername: envVars.DB_USERNAME,
  dbPassword: envVars.DB_PASSWORD,
  dbName: envVars.DB_NAME,
  jwtSecret: envVars.JWT_SECRET,
  googleClientId: envVars.GOOGLE_CLIENT_ID,
  emailVerificationCodeSecret: envVars.EMAIL_VERIFICATION_CODE_SECRET,
  brevoApiKey: envVars.BREVO_API_KEY,
  brevoSenderEmail: envVars.BREVO_SENDER_EMAIL,
  brevoSenderName: envVars.BREVO_SENDER_NAME,

  nodeEnv: envVars.NODE_ENV ?? 'development',
  frontendUrl: envVars.FRONTEND_URL,

  CLOUDINARY_CLOUD_NAME: envVars.CLOUDINARY_CLOUD_NAME,
  CLOUDINARY_API_KEY: envVars.CLOUDINARY_API_KEY,
  CLOUDINARY_API_SECRET: envVars.CLOUDINARY_API_SECRET,
};
