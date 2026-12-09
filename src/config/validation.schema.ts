import * as Joi from 'joi';

// Extend this schema as later tasks introduce new environment variables.
export const validationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'test', 'production')
    .default('development'),
  PORT: Joi.number().port().default(4000),
  CORS_ORIGINS: Joi.string().default('http://localhost:3000'),
  DATABASE_URL: Joi.string().uri().required(),

  // Admin authentication (Task 3)
  JWT_ADMIN_SECRET: Joi.string().min(32).required(),
  JWT_ADMIN_ACCESS_TTL: Joi.string()
    .pattern(/^\d+[smhd]?$/)
    .default('8h'),
  JWT_ADMIN_ISSUER: Joi.string().default('edms'),
  // Absolute lifetime of an admin login: refreshing never extends it.
  ADMIN_SESSION_TTL: Joi.string()
    .pattern(/^\d+[smhd]?$/)
    .default('8h'),
  COOKIE_SECURE: Joi.boolean().default(
    (parent: { NODE_ENV?: string }) => parent.NODE_ENV === 'production',
  ),

  // Employee (mobile) authentication, federated resource server (Task 4)
  EDL_CORE_JWT_ISSUER: Joi.string().required(),
  EDL_CORE_JWT_AUDIENCE: Joi.string().default('edms'),
  // Key source precedence: JWKS_URL > PUBLIC_KEY > SECRET (see employee-jwt.config.ts)
  EDL_CORE_JWKS_URL: Joi.string().uri(),
  EDL_CORE_JWT_PUBLIC_KEY: Joi.string(),
  // Must never be shared with the admin signing secret.
  EDL_CORE_JWT_SECRET: Joi.string()
    .min(32)
    .invalid(Joi.ref('JWT_ADMIN_SECRET'))
    .messages({
      'any.invalid': '{{#label}} must differ from JWT_ADMIN_SECRET',
    }),
  // Direct mobile app session exchange (optional; disabled when unset)
  MOBILE_APP_KEY: Joi.string()
    .min(32)
    .invalid(Joi.ref('JWT_ADMIN_SECRET'), Joi.ref('EDL_CORE_JWT_SECRET'))
    .messages({
      'any.invalid':
        '{{#label}} must differ from JWT_ADMIN_SECRET and EDL_CORE_JWT_SECRET',
    }),
  MOBILE_JWT_TTL: Joi.string()
    .pattern(/^\d+[smhd]?$/)
    .default('7d'),

  // Document storage (Task 7)
  STORAGE_DRIVER: Joi.string().valid('local', 's3').default('local'),
  STORAGE_LOCAL_ROOT: Joi.string().when('STORAGE_DRIVER', {
    is: 'local',
    then: Joi.required(),
  }),
  S3_ENDPOINT: Joi.string()
    .uri()
    .when('STORAGE_DRIVER', { is: 's3', then: Joi.required() }),
  S3_REGION: Joi.string().default('us-east-1'),
  S3_BUCKET: Joi.string().default('edl-legal-docs'),
  MINIO_ACCESS_KEY: Joi.string().when('STORAGE_DRIVER', {
    is: 's3',
    then: Joi.required(),
  }),
  MINIO_SECRET_KEY: Joi.string().when('STORAGE_DRIVER', {
    is: 's3',
    then: Joi.required(),
  }),
  // Empty disables server-side encryption
  S3_SSE: Joi.string().valid('AES256', 'aws:kms', '').default('AES256'),

  // Firebase Cloud Messaging (Task 12)
  FIREBASE_PROJECT_ID: Joi.string(),
  FIREBASE_CLIENT_EMAIL: Joi.string(),
  FIREBASE_PRIVATE_KEY: Joi.string(),
  FIREBASE_SERVICE_ACCOUNT_PATH: Joi.string(),
  FCM_DRY_RUN: Joi.boolean().default(
    (parent: { NODE_ENV?: string }) => parent.NODE_ENV !== 'production',
  ),
})
  .or('EDL_CORE_JWKS_URL', 'EDL_CORE_JWT_PUBLIC_KEY', 'EDL_CORE_JWT_SECRET')
  .with('MOBILE_APP_KEY', 'EDL_CORE_JWT_SECRET')
  .without('MOBILE_APP_KEY', ['EDL_CORE_JWKS_URL', 'EDL_CORE_JWT_PUBLIC_KEY']);
