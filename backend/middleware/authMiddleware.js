import jwt from 'jsonwebtoken';
import { query } from '../db.js';
import { getJwtSecret } from '../config/securityConfig.js';
export const createVerifyToken = (queryFn = query, secretProvider = getJwtSecret) => async (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : null;
  if (!token) {
    return res.status(401).json({ error: "Access Denied. No token provided." });
  }
  try {
    const verified = jwt.verify(token, secretProvider(), {
      issuer: 'faq-chatbot',
      algorithms: ['HS256']
    });
    if (!verified.jti || typeof verified.userId !== 'string') {
      return res.status(401).json({ error: 'Invalid session token.' });
    }
    const revoked = await queryFn(
      'SELECT 1 FROM revoked_tokens WHERE jti = $1 AND expires_at > NOW()',
      [verified.jti]
    );
    if (revoked.rowCount > 0) {
      return res.status(401).json({ error: 'This session has been logged out.' });
    }
    const userResult = await queryFn('SELECT id, role FROM users WHERE id = $1', [verified.userId]);
    if (userResult.rowCount === 0) {
      return res.status(401).json({ error: "Session user no longer exists. Please register or log in again." });
    }
    req.user = { ...verified, role: userResult.rows[0].role };
    req.token = token;
    next();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Your session has expired. Please log in again.' });
    }
    if (error.name === 'JsonWebTokenError' || error.name === 'NotBeforeError') {
      return res.status(401).json({ error: 'Invalid session token.' });
    }
    console.error('Authentication middleware error:', error);
    return res.status(500).json({ error: 'Authentication service unavailable.' });
  }
};

export const verifyToken = createVerifyToken();
export const requireAdmin = (req, res, next) => {
  if (req.user?.role !== 'admin') {
    return res.status(403).json({ error: 'Administrator access is required.' });
  }
  next();
};