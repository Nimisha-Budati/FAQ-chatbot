import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { query } from '../db.js';
import { getJwtSecret } from '../config/securityConfig.js';
import { validateRegistration, validateLogin } from '../utils/validation.js';
export const registerUser = async (req, res) => {
  try {
    const validation = validateRegistration(req.body);
    if (!validation.valid) return res.status(400).json({ error: validation.error });
    const { email: normalizedEmail, password, name } = validation.value;
    const existingUser = await query('SELECT id FROM users WHERE email = $1', [normalizedEmail]);
    if (existingUser.rowCount > 0) {
      return res.status(400).json({ error: "A user with this email already exists." });
    }
    const salt = await bcrypt.genSalt(10);
    const hashedPassword = await bcrypt.hash(password, salt);
    await query(
      'INSERT INTO users (id, name, email, password_hash) VALUES ($1, $2, $3, $4)',
      [Date.now().toString(), name || 'User', normalizedEmail, hashedPassword]
    );
    res.status(201).json({ success: true, message: "User registered successfully!" });
  } catch (error) {
    console.error("Registration Error:", error);
    res.status(500).json({ error: "Server error during registration." });
  }
};
export const loginUser = async (req, res) => {
  try {
    const validation = validateLogin(req.body);
    if (!validation.valid) return res.status(400).json({ error: validation.error });
    const { email, password, mode } = validation.value;
    const result = await query('SELECT id, name, email, password_hash, role FROM users WHERE email = $1', [email]);
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
      return res.status(401).json({ error: "Invalid email or password credentials." });
    }
    if (mode === 'admin' && user.role !== 'admin') {
      return res.status(403).json({ error: "This account does not have administrator access." });
    }
    if (mode === 'user' && user.role === 'admin') {
      return res.status(403).json({ error: "Use Admin Login for this administrator account." });
    }
    const token = jwt.sign(
      { userId: user.id, email: user.email, name: user.name, role: user.role },
      getJwtSecret(),
      { expiresIn: '24h', jwtid: crypto.randomUUID(), issuer: 'faq-chatbot' }
    );
    res.status(200).json({
      success: true,
      token,
      user: { id: user.id, name: user.name, email: user.email, role: user.role }
    });
  } catch (error) {
    console.error("Login Error:", error);
    res.status(500).json({ error: "Server error during login authentication." });
  }
};

export const logoutUser = async (req, res) => {
  try {
    const verified = req.user;
    if (!verified?.jti || !verified?.exp) {
      return res.status(400).json({ error: 'Invalid logout session.' });
    }
    await query(
      `INSERT INTO revoked_tokens (jti, user_id, expires_at)
       VALUES ($1, $2, to_timestamp($3))
       ON CONFLICT (jti) DO NOTHING`,
      [verified.jti, verified.userId, verified.exp]
    );
    return res.status(200).json({ success: true, message: 'Logged out successfully.' });
  } catch (error) {
    console.error('Logout Error:', error);
    return res.status(500).json({ error: 'Could not complete logout.' });
  }
};