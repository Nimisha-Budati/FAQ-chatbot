import 'dotenv/config';
import fs from 'fs';

export const validateStartupConfiguration = () => {
  const errors = [];
  if (!process.env.DATABASE_URL) errors.push('DATABASE_URL');
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.trim().length < 32) {
    errors.push('JWT_SECRET (at least 32 characters)');
  }
  if (!process.env.GEMINI_API_KEY?.trim()) {
    errors.push('GEMINI_API_KEY');
  }

  if (process.env.NODE_ENV === 'production') {
    if (!process.env.ADMIN_EMAIL || !process.env.ADMIN_PASSWORD) {
      errors.push('ADMIN_EMAIL and ADMIN_PASSWORD');
    }
  }
  if (errors.length > 0) {
    throw new Error(`Missing or invalid required environment configuration: ${errors.join(', ')}`);
  }
};

export const getJwtSecret = () => {
  if (!process.env.JWT_SECRET || process.env.JWT_SECRET.trim().length < 32) {
    throw new Error('JWT_SECRET must contain at least 32 characters.');
  }
  return process.env.JWT_SECRET;
};

export const parsePositiveInteger = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
};

export const getRateLimitConfiguration = () => ({
  login: {
    windowMs: parsePositiveInteger(process.env.LOGIN_RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
    limit: parsePositiveInteger(process.env.LOGIN_RATE_LIMIT_MAX, 10)
  },
  register: {
    windowMs: parsePositiveInteger(process.env.REGISTER_RATE_LIMIT_WINDOW_MS, 60 * 60 * 1000),
    limit: parsePositiveInteger(process.env.REGISTER_RATE_LIMIT_MAX, 5)
  },
  chat: {
    windowMs: parsePositiveInteger(process.env.CHAT_RATE_LIMIT_WINDOW_MS, 60 * 1000),
    limit: parsePositiveInteger(process.env.CHAT_RATE_LIMIT_MAX, 60)
  },
  summarize: {
    windowMs: parsePositiveInteger(process.env.SUMMARIZE_RATE_LIMIT_WINDOW_MS, 60 * 1000),
    limit: parsePositiveInteger(process.env.SUMMARIZE_RATE_LIMIT_MAX, 6)
  }
});

export const getAllowedOrigins = () => {
  const configured = process.env.ALLOWED_ORIGINS?.split(',')
    .map(origin => origin.trim())
    .filter(Boolean);
  return configured?.length
    ? configured
    : (process.env.NODE_ENV === 'production'
      ? []
      : ['http://localhost:5173', 'http://localhost:3000']);
};

export const corsOriginCallback = (origin, callback) => {
  if (!origin) return callback(null, true);
  if (getAllowedOrigins().includes(origin)) return callback(null, true);
  return callback(new Error('Origin is not allowed by CORS policy.'));
};

export const getDatabaseSslConfiguration = () => {
  const mode = process.env.DATABASE_SSL?.toLowerCase();
  if (mode === 'disable' || (!mode && process.env.NODE_ENV !== 'production')) return false;

  const caPath = process.env.PGSSLROOTCERT;
  const ca = caPath ? fs.readFileSync(caPath, 'utf8') : undefined;
  return {
    rejectUnauthorized: true,
    ...(ca ? { ca } : {})
  };
};

export const getGeminiGenerationConfiguration = () => {
  const parsedTemp = Number.parseFloat(process.env.GEMINI_TEMPERATURE);
  const temperature = Number.isFinite(parsedTemp) && parsedTemp >= 0 && parsedTemp <= 2
    ? parsedTemp
    : 0.3;

  return {
    model: process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash',
    fallbackModels: ['gemini-3.5-flash-lite', 'gemini-3.5-flash'],
    temperature,
    maxOutputTokens: parsePositiveInteger(process.env.GEMINI_MAX_OUTPUT_TOKENS, 1024),
    timeoutMs: parsePositiveInteger(process.env.GEMINI_TIMEOUT_MS, 30000)
  };
};
