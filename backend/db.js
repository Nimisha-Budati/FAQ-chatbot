import pg from 'pg';
import dotenv from 'dotenv';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';

dotenv.config();

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is required to connect to PostgreSQL.');
}

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
});

export const query = (text, params) => pool.query(text, params);

export const initializeDatabase = async () => {
  await query(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS faqs (
      id BIGSERIAL PRIMARY KEY,
      question TEXT NOT NULL,
      answer TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS feedback (
      id BIGSERIAL PRIMARY KEY,
      message_id TEXT,
      query TEXT NOT NULL,
      answer TEXT NOT NULL,
      feedback TEXT NOT NULL,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS unanswered_questions (
      id BIGSERIAL PRIMARY KEY,
      query TEXT NOT NULL,
      detected_confidence INTEGER NOT NULL,
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE UNIQUE INDEX IF NOT EXISTS feedback_user_message_unique
      ON feedback (user_id, message_id)
      WHERE message_id IS NOT NULL;
  `);

  await migrateJsonData();
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const readJson = async (fileName) => {
  try {
    return JSON.parse(await fs.readFile(path.join(__dirname, 'data', fileName), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
};

const migrateJsonData = async () => {
  const counts = await query(`
    SELECT 'users' AS table_name, COUNT(*)::int AS count FROM users
    UNION ALL SELECT 'faqs', COUNT(*)::int FROM faqs
    UNION ALL SELECT 'feedback', COUNT(*)::int FROM feedback
    UNION ALL SELECT 'unanswered_questions', COUNT(*)::int FROM unanswered_questions
  `);
  const existing = Object.fromEntries(counts.rows.map(row => [row.table_name, row.count]));
  const client = await pool.connect();

  try {
    await client.query('BEGIN');
    if (existing.users === 0) {
      for (const user of await readJson('users.json')) {
        await client.query(
          'INSERT INTO users (id, name, email, password_hash, created_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING',
          [user.id, user.name, user.email.toLowerCase(), user.password, user.createdAt]
        );
      }
    }
    if (existing.faqs === 0) {
      for (const faq of await readJson('faq.json')) {
        await client.query(
          'INSERT INTO faqs (question, answer, category, user_id) VALUES ($1, $2, $3, $4)',
          [faq.question, faq.answer, faq.category || 'General', faq.userId || null]
        );
      }
    }
    if (existing.feedback === 0) {
      for (const item of await readJson('feedback.json')) {
        await client.query(
          'INSERT INTO feedback (message_id, query, answer, feedback, user_id, created_at) VALUES ($1, $2, $3, $4, $5, $6)',
          [item.messageId || null, item.query, item.answer, item.feedback, item.userId || null, item.timestamp]
        );
      }
    }
    if (existing.unanswered_questions === 0) {
      for (const item of await readJson('unanswered.json')) {
        await client.query(
          'INSERT INTO unanswered_questions (query, detected_confidence, user_id, created_at) VALUES ($1, $2, $3, $4)',
          [item.query, item.detectedConfidence, item.userId || null, item.timestamp]
        );
      }
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
};
