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
    .default('15m'),
  JWT_ADMIN_ISSUER: Joi.string().default('edms'),
  REFRESH_TOKEN_TTL_DAYS: Joi.number().integer().min(1).default(7),
  COOKIE_SECURE: Joi.boolean().default(
    (parent: { NODE_ENV?: string }) => parent.NODE_ENV === 'production',
  ),
});
