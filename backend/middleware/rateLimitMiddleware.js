import { rateLimit } from 'express-rate-limit';
import { getRateLimitConfiguration } from '../config/securityConfig.js';

const createLimiter = (windowMs, limit, message) => rateLimit({
  windowMs,
  limit,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (req, res) => res.status(429).json({
    error: message,
    retryAfterSeconds: Math.ceil((req.rateLimit.resetTime?.getTime() - Date.now()) / 1000)
  })
});

const config = getRateLimitConfiguration();

export const loginLimiter = createLimiter(
  config.login.windowMs,
  config.login.limit,
  'Too many login attempts. Please wait before trying again.'
);

export const registrationLimiter = createLimiter(
  config.register.windowMs,
  config.register.limit,
  'Too many registration attempts. Please wait before trying again.'
);

export const chatLimiter = createLimiter(
  config.chat.windowMs,
  config.chat.limit,
  'Too many chat requests. Please wait a moment and try again.'
);

export const summarizeLimiter = createLimiter(
  config.summarize.windowMs,
  config.summarize.limit,
  'Too many summarization requests. Please wait before trying again.'
);

export const documentUploadLimiter = createLimiter(
  60 * 60 * 1000,
  10,
  'Too many document uploads. Please wait before uploading another PDF.'
);
