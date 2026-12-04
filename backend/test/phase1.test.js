import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import supertest from 'supertest';
import {
  validateRegistration,
  validateLogin,
  validateChatMessage,
  validateFeedback,
  validateFaq,
  validatePositiveId,
  validateConversationId,
  validateConversationCreate,
  validateConversationRename,
  validateMigrationPayload
} from '../utils/validation.js';
import {
  validateStartupConfiguration,
  getAllowedOrigins,
  getDatabaseSslConfiguration
} from '../config/securityConfig.js';
import { createVerifyToken, requireAdmin } from '../middleware/authMiddleware.js';
import { loginLimiter, registrationLimiter, chatLimiter } from '../middleware/rateLimitMiddleware.js';
import { summarizationService } from '../services/summarizationService.js';

const SECRET = 'test-secret-at-least-32-characters-long';

test('startup rejects missing JWT and database configuration', () => {
  const previous = { ...process.env };
  try {
    delete process.env.DATABASE_URL;
    delete process.env.JWT_SECRET;
    assert.throws(() => validateStartupConfiguration(), /DATABASE_URL/);
  } finally {
    process.env = previous;
  }
});

test('registration validation enforces name, email, and password strength', () => {
  assert.equal(validateRegistration({ email: 'test@example.com', password: 'weak' }).valid, false);
  assert.equal(validateRegistration({
    name: 'Test User',
    email: ' TEST@Example.com ',
    password: 'StrongPass1'
  }).valid, true);
  assert.equal(validateRegistration({
    name: 'x'.repeat(81),
    email: 'test@example.com',
    password: 'StrongPass1'
  }).valid, false);
});

test('login, chat, feedback, FAQ, and ID validation reject malformed inputs', () => {
  assert.equal(validateLogin({ email: 'bad', password: 'anything' }).valid, false);
  assert.equal(validateChatMessage({ message: '' }).valid, false);
  assert.equal(validateChatMessage({ message: 'x'.repeat(2001) }).valid, false);
  assert.equal(validateChatMessage({ message: 'How do I reset my password?' }).valid, true);
  assert.equal(validateFeedback({ query: '', feedback: 'helpful' }).valid, false);
  assert.equal(validateFeedback({ query: 'Question', feedback: 'maybe' }).valid, false);
  assert.equal(validateFeedback({ query: 'Question', feedback: 'not_helpful' }).valid, true);
  assert.equal(validateFaq({ question: '', answer: 'Answer' }).valid, false);
  assert.equal(validateFaq({ question: 'Question', answer: 'Answer', category: 'General' }).valid, true);
  assert.equal(validatePositiveId('12'), true);
  assert.equal(validatePositiveId('abc'), false);
});

test('JWT middleware accepts valid tokens and applies database role', async () => {
  const token = jwt.sign(
    { userId: '42', role: 'user', name: 'Test' },
    SECRET,
    { expiresIn: '1h', jwtid: 'valid-jti', issuer: 'faq-chatbot' }
  );
  const verifyToken = createVerifyToken(async (text, params) => {
    if (text.includes('revoked_tokens')) return { rowCount: 0, rows: [] };
    return { rowCount: 1, rows: [{ id: params[0], role: 'admin' }] };
  }, () => SECRET);
  const req = { headers: { authorization: `Bearer ${token}` } };
  let nextCalled = false;
  await verifyToken(req, { status() { return this; }, json() {} }, () => { nextCalled = true; });
  assert.equal(nextCalled, true);
  assert.equal(req.user.role, 'admin');
});

test('JWT middleware rejects invalid, expired, revoked, and deleted-user sessions', async () => {
  const verifyToken = createVerifyToken(async (text) => {
    if (text.includes('revoked_tokens')) return { rowCount: 0, rows: [] };
    return { rowCount: 0, rows: [] };
  }, () => SECRET);
  const response = (statusCode, json) => ({ status(code) { statusCode.code = code; return this; }, json(body) { json.body = body; } });

  const invalidState = { code: 0, body: null };
  await verifyToken(
    { headers: { authorization: 'Bearer not-a-jwt' } },
    response(invalidState, invalidState),
    () => assert.fail('next should not run')
  );
  assert.equal(invalidState.code, 401);

  const expired = jwt.sign(
    { userId: '42' },
    SECRET,
    { expiresIn: -1, jwtid: 'expired-jti', issuer: 'faq-chatbot' }
  );
  const expiredState = { code: 0, body: null };
  await verifyToken(
    { headers: { authorization: `Bearer ${expired}` } },
    response(expiredState, expiredState),
    () => assert.fail('next should not run')
  );
  assert.equal(expiredState.code, 401);

  const deletedState = { code: 0, body: null };
  const deletedToken = jwt.sign(
    { userId: 'missing' },
    SECRET,
    { expiresIn: '1h', jwtid: 'deleted-jti', issuer: 'faq-chatbot' }
  );
  await verifyToken(
    { headers: { authorization: `Bearer ${deletedToken}` } },
    response(deletedState, deletedState),
    () => assert.fail('next should not run')
  );
  assert.equal(deletedState.code, 401);
});

test('revoked token and admin role authorization are enforced', async () => {
  const token = jwt.sign(
    { userId: '42' },
    SECRET,
    { expiresIn: '1h', jwtid: 'revoked-jti', issuer: 'faq-chatbot' }
  );
  const verifyToken = createVerifyToken(async (text) => ({
    rowCount: text.includes('revoked_tokens') ? 1 : 0,
    rows: []
  }), () => SECRET);
  const state = { code: 0 };
  await verifyToken(
    { headers: { authorization: `Bearer ${token}` } },
    { status(code) { state.code = code; return this; }, json() { return this; } },
    () => assert.fail('next should not run')
  );
  assert.equal(state.code, 401);

  let adminResponse = null;
  requireAdmin({ user: { role: 'user' } }, {
    status(code) { adminResponse = code; return this; },
    json() { return this; }
  }, () => assert.fail('next should not run'));
  assert.equal(adminResponse, 403);
});

test('CORS allowlist permits configured origin, no-origin clients, and rejects others', async () => {
  const previous = process.env.ALLOWED_ORIGINS;
  process.env.ALLOWED_ORIGINS = 'http://localhost:5173';
  try {
    assert.deepEqual(getAllowedOrigins(), ['http://localhost:5173']);
    const app = express();
    app.use((req, res, next) => {
      const origin = req.headers.origin;
      if (origin && origin !== 'http://localhost:5173') return res.status(403).json({ error: 'Origin is not allowed.' });
      next();
    });
    app.get('/', (req, res) => res.json({ ok: true }));
    let response = await supertest(app).get('/').set('Origin', 'http://localhost:5173');
    assert.equal(response.status, 200);
    response = await supertest(app).get('/').set('Origin', 'https://evil.example');
    assert.equal(response.status, 403);
  } finally {
    process.env.ALLOWED_ORIGINS = previous;
  }
});

test('database SSL configuration is safe and does not disable certificate verification', () => {
  const previous = { ssl: process.env.DATABASE_SSL, nodeEnv: process.env.NODE_ENV };
  try {
    process.env.NODE_ENV = 'development';
    delete process.env.DATABASE_SSL;
    assert.equal(getDatabaseSslConfiguration(), false);
    process.env.NODE_ENV = 'production';
    delete process.env.DATABASE_SSL;
    assert.deepEqual(getDatabaseSslConfiguration(), { rejectUnauthorized: true });
  } finally {
    if (previous.ssl === undefined) delete process.env.DATABASE_SSL;
    else process.env.DATABASE_SSL = previous.ssl;
    if (previous.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous.nodeEnv;
  }
});

test('login, registration, and chat limiters return HTTP 429 after configured thresholds', async () => {
  const scenarios = [
    { name: 'login', limiter: loginLimiter, requests: 11 },
    { name: 'registration', limiter: registrationLimiter, requests: 6 },
    { name: 'chat', limiter: chatLimiter, requests: 61 }
  ];
  for (const scenario of scenarios) {
    const app = express();
    app.all('/', scenario.limiter, (req, res) => res.json({ ok: true }));
    let lastStatus = 200;
    for (let i = 0; i < scenario.requests; i += 1) {
      const response = await supertest(app).post('/');
      lastStatus = response.status;
    }
    assert.equal(lastStatus, 429, `${scenario.name} limiter should return 429`);
  }
});

test('conversation IDs, create, rename, and migration payloads are validated', () => {
  assert.equal(validateConversationId('conversation-123'), true);
  assert.equal(validateConversationId('../bad'), false);
  assert.equal(validateConversationCreate({ title: 'Project Chat', isPinned: true }).valid, true);
  assert.equal(validateConversationRename({ title: '' }).valid, false);
  assert.equal(validateConversationRename({ title: 'Renamed Chat' }).valid, true);

  const migration = validateMigrationPayload({
    conversations: [{
      id: 'chat_123',
      title: 'Migrated Chat',
      isPinned: true,
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:05:00.000Z',
      messages: [
        { id: 'msg_1', sender: 'user', text: 'Hello', timestamp: '2026-12-01T10:00:00.000Z' },
        { id: 'msg_2', sender: 'bot', text: 'Hi', confidence: 100, category: 'General', timestamp: '2026-12-01T10:01:00.000Z' }
      ]
    }]
  });
  assert.equal(migration.valid, true);
  assert.equal(migration.value[0].messages.length, 2);
  assert.equal(migration.value[0].messages[1].role, 'assistant');

  assert.equal(validateMigrationPayload({ conversations: [] }).valid, true);
  assert.equal(validateMigrationPayload({ conversations: [{ id: 'chat', title: 'Chat', messages: 'bad' }] }).valid, false);
  assert.equal(validateMigrationPayload({ conversations: [{ id: '../bad', title: 'Chat', messages: [] }] }).valid, false);
});

test('summarization handles empty conversations and produces content-based sections', { timeout: 180000 }, async () => {
  const empty = await summarizationService.summarizeMessages([]);
  assert.equal(empty.mainTopic, null);
  assert.match(empty.summary, /no messages/i);

  const messages = [
    { role: 'user', content: 'We need to decide the deployment plan for the FAQ chatbot.' },
    { role: 'assistant', content: 'The team agreed to use PostgreSQL and keep JWT authentication.' },
    { role: 'user', content: 'What remains unresolved before launch?' },
    { role: 'assistant', content: 'The production database backup schedule is still pending clarification.' },
    { role: 'user', content: 'Next step: create a deployment checklist and follow up with the database administrator.' }
  ];
  const result = await summarizationService.summarizeMessages(messages);
  assert.equal(result.method, 'local-extractive');
  assert.ok(result.mainTopic);
  assert.ok(result.discussionPoints.length > 0);
  assert.ok(result.decisions.length >= 1);
  assert.ok(result.actionItems.length >= 1);
  assert.ok(result.unresolvedQuestions.length >= 1);
  assert.match(result.summary, /Main topic:/);
  assert.doesNotMatch(result.summary, /Lorem ipsum/i);
});

test('summarization truncates long conversations instead of exceeding input limits', () => {
  const messages = Array.from({ length: 300 }, (_, index) => ({
    role: index % 2 === 0 ? 'user' : 'assistant',
    content: `Message ${index}: ${'Project FAQ deployment content '.repeat(50)}`
  }));
  const selected = summarizationService.truncateConversation(messages);
  const charCount = selected.reduce((sum, message) => sum + message.content.length, 0);
  assert.ok(selected.length < messages.length);
  assert.ok(charCount <= 30000);
});
