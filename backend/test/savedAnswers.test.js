import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import supertest from 'supertest';
import { createSavedAnswersRouter } from '../routes/savedAnswers.js';

const assistantMessage = {
  id: 'assistant-1',
  user_id: 'user-a',
  conversation_id: 'conversation-1',
  role: 'assistant',
  content: 'Keep PostgreSQL as the source of truth.',
  confidence: 92,
  category: 'Architecture'
};

const userMessage = {
  ...assistantMessage,
  id: 'user-message-1',
  role: 'user'
};

const createDatabase = () => {
  const messages = new Map([
    [assistantMessage.id, { ...assistantMessage }],
    [userMessage.id, { ...userMessage }],
    ['private-answer', {
      ...assistantMessage,
      id: 'private-answer',
      user_id: 'user-b',
      conversation_id: 'conversation-b'
    }]
  ]);
  const conversations = new Map([
    ['conversation-1', { id: 'conversation-1', user_id: 'user-a', title: 'Architecture notes' }],
    ['conversation-b', { id: 'conversation-b', user_id: 'user-b', title: 'Private discussion' }]
  ]);
  const answers = new Map();
  const database = {
    messages,
    conversations,
    answers,
    async query(sql, params) {
      if (sql.includes('INSERT INTO saved_answers')) {
        const [id, messageId, userId] = params;
        const source = messages.get(messageId);
        const conversation = source && conversations.get(source.conversation_id);
        if (!source || source.user_id !== userId || source.role !== 'assistant' ||
          !conversation || conversation.user_id !== userId) {
          return { rowCount: 0, rows: [] };
        }
        if ([...answers.values()].some(answer =>
          answer.user_id === userId && answer.source_message_id === messageId
        )) return { rowCount: 0, rows: [] };
        const answer = {
          id,
          user_id: userId,
          source_message_id: source.id,
          source_conversation_id: source.conversation_id,
          original_conversation_title: conversation.title,
          answer_content: source.content,
          source_metadata: { confidence: source.confidence, category: source.category },
          created_at: new Date('2026-12-01T10:00:00.000Z')
        };
        answers.set(id, answer);
        return { rowCount: 1, rows: [{ ...answer }] };
      }

      if (sql.includes('WHERE b.user_id = $1 AND b.source_message_id = $2')) {
        const answer = [...answers.values()].find(item =>
          item.user_id === params[0] && item.source_message_id === params[1]
        );
        if (!answer) return { rowCount: 0, rows: [] };
        const conversation = conversations.get(answer.source_conversation_id);
        return {
          rowCount: 1,
          rows: [{
            ...answer,
            conversation_available_id: conversation?.id || null,
            conversation_title: conversation?.title || null
          }]
        };
      }

      if (sql.includes('FROM saved_answers b')) {
        const [userId, search] = params;
        const rows = [...answers.values()]
          .filter(answer => answer.user_id === userId &&
            (!search || answer.answer_content.toLowerCase().includes(search.toLowerCase())))
          .sort((left, right) => right.created_at - left.created_at)
          .map(answer => {
            const conversation = conversations.get(answer.source_conversation_id);
            return {
              ...answer,
              conversation_available_id: conversation?.id || null,
              conversation_title: conversation?.title || null
            };
          });
        return { rowCount: rows.length, rows };
      }

      if (sql.includes('DELETE FROM saved_answers')) {
        const [id, userId] = params;
        const answer = answers.get(id);
        if (!answer || answer.user_id !== userId) return { rowCount: 0, rows: [] };
        answers.delete(id);
        return { rowCount: 1, rows: [{ id }] };
      }
      throw new Error('Unexpected SQL in saved-answer test.');
    }
  };
  return database;
};

const createTestApp = database => {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    if (req.headers['x-test-user']) req.user = { userId: req.headers['x-test-user'] };
    next();
  });
  app.use('/api/saved-answers', createSavedAnswersRouter(database, (req, res, next) => next()));
  return app;
};

test('saved answers require an authenticated user and validate source IDs', async () => {
  const app = createTestApp(createDatabase());
  let response = await supertest(app).get('/api/saved-answers');
  assert.equal(response.status, 401);
  response = await supertest(app)
    .post('/api/saved-answers')
    .set('x-test-user', 'user-a')
    .send({ messageId: '../invalid' });
  assert.equal(response.status, 400);
});

test('saving verifies source ownership and assistant role and prevents duplicates', async () => {
  const app = createTestApp(createDatabase());
  const save = messageId => supertest(app)
    .post('/api/saved-answers')
    .set('x-test-user', 'user-a')
    .send({ messageId });

  let response = await save(assistantMessage.id);
  assert.equal(response.status, 201);
  assert.equal(response.body.answer.answer, assistantMessage.content);
  assert.equal(response.body.answer.conversationTitle, 'Architecture notes');
  response = await save(assistantMessage.id);
  assert.equal(response.status, 200);
  assert.equal(response.body.alreadySaved, true);

  response = await save(userMessage.id);
  assert.equal(response.status, 404);
  response = await save('private-answer');
  assert.equal(response.status, 404);
  response = await save('missing-message');
  assert.equal(response.status, 404);
});

test('saved answers are listed, searchable, owner-scoped, and removable', async () => {
  const database = createDatabase();
  const app = createTestApp(database);
  const saved = await supertest(app)
    .post('/api/saved-answers')
    .set('x-test-user', 'user-a')
    .send({ messageId: assistantMessage.id });
  const id = saved.body.answer.id;

  let response = await supertest(app)
    .get('/api/saved-answers?q=PostgreSQL')
    .set('x-test-user', 'user-a');
  assert.equal(response.status, 200);
  assert.equal(response.body.length, 1);
  response = await supertest(app)
    .get('/api/saved-answers?q=missing')
    .set('x-test-user', 'user-a');
  assert.deepEqual(response.body, []);
  response = await supertest(app).get('/api/saved-answers').set('x-test-user', 'user-b');
  assert.deepEqual(response.body, []);

  response = await supertest(app).delete(`/api/saved-answers/${id}`).set('x-test-user', 'user-b');
  assert.equal(response.status, 404);
  response = await supertest(app).delete(`/api/saved-answers/${id}`).set('x-test-user', 'user-a');
  assert.equal(response.status, 200);
  response = await supertest(app).get('/api/saved-answers').set('x-test-user', 'user-a');
  assert.deepEqual(response.body, []);
});

test('saved content remains available when its source conversation is deleted', async () => {
  const database = createDatabase();
  const app = createTestApp(database);
  const saved = await supertest(app)
    .post('/api/saved-answers')
    .set('x-test-user', 'user-a')
    .send({ messageId: assistantMessage.id });
  const id = saved.body.answer.id;
  const answer = database.answers.get(id);
  answer.source_conversation_id = null;
  answer.source_message_id = null;
  database.conversations.delete('conversation-1');

  const response = await supertest(app).get('/api/saved-answers').set('x-test-user', 'user-a');
  assert.equal(response.status, 200);
  assert.equal(response.body[0].answer, assistantMessage.content);
  assert.equal(response.body[0].conversationAvailable, false);
  assert.equal(response.body[0].conversationTitle, 'Architecture notes');
});

test('database failures return generic saved-answer API errors', async () => {
  const app = createTestApp({
    async query() {
      throw new Error('private database details');
    }
  });
  const response = await supertest(app).get('/api/saved-answers').set('x-test-user', 'user-a');
  assert.equal(response.status, 500);
  assert.deepEqual(response.body, { error: 'Could not load saved answers.' });
  assert.doesNotMatch(JSON.stringify(response.body), /private database details/);
});
