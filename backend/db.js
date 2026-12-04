import pg from 'pg';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { getDatabaseSslConfiguration } from './config/securityConfig.js';

dotenv.config();

const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: getDatabaseSslConfiguration()
});

export const query = (text, params) => pool.query(text, params);

export const initializeDatabase = async () => {
  await query(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'user';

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

    CREATE TABLE IF NOT EXISTS chat_questions (
      id BIGSERIAL PRIMARY KEY,
      query TEXT NOT NULL,
      answer TEXT NOT NULL,
      confidence INTEGER NOT NULL DEFAULT 0,
      matched BOOLEAN NOT NULL DEFAULT FALSE,
      category TEXT NOT NULL DEFAULT 'General',
      user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE UNIQUE INDEX IF NOT EXISTS feedback_user_message_unique
      ON feedback (user_id, message_id)
      WHERE message_id IS NOT NULL;

    CREATE TABLE IF NOT EXISTS revoked_tokens (
      jti TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL,
      revoked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT 'New Discussion',
      is_pinned BOOLEAN NOT NULL DEFAULT FALSE,
      migration_key TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE UNIQUE INDEX IF NOT EXISTS conversations_user_migration_unique
      ON conversations (user_id, migration_key)
      WHERE migration_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS conversations_user_updated_idx
      ON conversations (user_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS conversations_title_search_idx
      ON conversations USING btree (lower(title));

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
      content TEXT NOT NULL,
      confidence INTEGER,
      category TEXT,
      feedback_status TEXT,
      idempotency_key TEXT,
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE UNIQUE INDEX IF NOT EXISTS chat_messages_conversation_idempotency_unique
      ON chat_messages (conversation_id, idempotency_key)
      WHERE idempotency_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS chat_messages_conversation_created_idx
      ON chat_messages (conversation_id, created_at ASC);
    CREATE INDEX IF NOT EXISTS chat_messages_conversation_content_idx
      ON chat_messages USING gin (to_tsvector('english', content));

    CREATE TABLE IF NOT EXISTS saved_answers (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      source_conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
      source_message_id TEXT REFERENCES chat_messages(id) ON DELETE SET NULL,
      original_conversation_title TEXT NOT NULL,
      answer_content TEXT NOT NULL,
      source_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE UNIQUE INDEX IF NOT EXISTS saved_answers_user_source_message_unique
      ON saved_answers (user_id, source_message_id)
      WHERE source_message_id IS NOT NULL;
    CREATE INDEX IF NOT EXISTS saved_answers_user_created_idx
      ON saved_answers (user_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      filename TEXT NOT NULL,
      file_hash CHAR(64) NOT NULL,
      file_size BIGINT NOT NULL CHECK (file_size > 0),
      page_count INTEGER NOT NULL CHECK (page_count > 0),
      chunk_count INTEGER NOT NULL DEFAULT 0 CHECK (chunk_count >= 0),
      extracted_text TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ready' CHECK (status IN ('processing', 'ready', 'failed')),
      processing_error TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (user_id, file_hash)
    );

    ALTER TABLE documents ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'ready';
    ALTER TABLE documents ADD COLUMN IF NOT EXISTS processing_error TEXT;
    ALTER TABLE documents ALTER COLUMN chunk_count SET DEFAULT 0;
    ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_chunk_count_check;
    ALTER TABLE documents ADD CONSTRAINT documents_chunk_count_check CHECK (chunk_count >= 0);
    ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_status_check;
    ALTER TABLE documents ADD CONSTRAINT documents_status_check CHECK (status IN ('processing', 'ready', 'failed'));

    UPDATE documents
    SET status = 'failed',
        processing_error = 'Processing was interrupted before completion. Please delete and re-upload this PDF.'
    WHERE status = 'processing';

    CREATE INDEX IF NOT EXISTS documents_user_created_idx
      ON documents (user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS documents_extracted_text_search_idx
      ON documents USING gin (to_tsvector('english', extracted_text));

    CREATE TABLE IF NOT EXISTS document_chunks (
      id BIGSERIAL PRIMARY KEY,
      document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      chunk_index INTEGER NOT NULL CHECK (chunk_index >= 0),
      page_number INTEGER NOT NULL CHECK (page_number > 0),
      content TEXT NOT NULL,
      embedding REAL[] NOT NULL
        CHECK (array_ndims(embedding) = 1 AND array_length(embedding, 1) IN (512, 768)),
      UNIQUE (document_id, chunk_index)
    );

    ALTER TABLE document_chunks DROP CONSTRAINT IF EXISTS document_chunks_embedding_check;
    ALTER TABLE document_chunks ADD CONSTRAINT document_chunks_embedding_check
      CHECK (array_ndims(embedding) = 1 AND array_length(embedding, 1) IN (512, 768));

    CREATE INDEX IF NOT EXISTS document_chunks_document_idx
      ON document_chunks (document_id, chunk_index);

    DELETE FROM revoked_tokens WHERE expires_at <= NOW();
  `);

  await migrateJsonData();
  await ensureAdminUser();
};

const ensureAdminUser = async () => {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  if (!email || !password) return;

  const existing = await query('SELECT id FROM users WHERE email = $1', [email]);
  const passwordHash = await bcrypt.hash(password, 12);
  if (existing.rowCount > 0) {
    await query('UPDATE users SET role = $1, password_hash = $2 WHERE email = $3', ['admin', passwordHash, email]);
    return;
  }

  await query(
    'INSERT INTO users (id, name, email, password_hash, role) VALUES ($1, $2, $3, $4, $5)',
    [Date.now().toString(), process.env.ADMIN_NAME || 'Administrator', email, passwordHash, 'admin']
  );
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
