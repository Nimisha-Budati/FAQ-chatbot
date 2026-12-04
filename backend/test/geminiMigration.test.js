import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EMBEDDING_DIMENSIONS,
  EmbeddingServiceError,
  cosineSimilarity,
  embedTexts,
  validateEmbeddingConfiguration
} from '../services/embeddingService.js';
import { FaqService } from '../services/faqService.js';
import { SummarizationService } from '../services/summarizationService.js';
import { DocumentService } from '../services/documentService.js';
import { validateStartupConfiguration } from '../config/securityConfig.js';

test('startup and embedding configuration require GEMINI_API_KEY', () => {
  const prevKey = process.env.GEMINI_API_KEY;
  const prevDb = process.env.DATABASE_URL;
  const prevJwt = process.env.JWT_SECRET;
  try {
    process.env.DATABASE_URL = 'postgresql://postgres:pass@127.0.0.1:5432/faq-chatbot';
    process.env.JWT_SECRET = 'a'.repeat(32);
    delete process.env.GEMINI_API_KEY;

    assert.throws(() => validateStartupConfiguration(), /GEMINI_API_KEY/);
    assert.throws(() => validateEmbeddingConfiguration(), /GEMINI_API_KEY/);

    process.env.GEMINI_API_KEY = 'test-gemini-key';
    assert.doesNotThrow(() => validateStartupConfiguration());
    assert.doesNotThrow(() => validateEmbeddingConfiguration());
  } finally {
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
    if (prevDb === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDb;
    if (prevJwt === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevJwt;
  }
});

test('embeddingService computes cosine similarity, sends header auth, and batches requests cleanly', async () => {
  assert.equal(cosineSimilarity([1, 0], [1, 0]), 1);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.equal(cosineSimilarity([1, 0], [1]), -1);

  const prevKey = process.env.GEMINI_API_KEY;
  const calls = [];

  try {
    process.env.GEMINI_API_KEY = 'fake-test-key';
    const vectors = await embedTexts(['First text', 'Second text'], {
      taskType: 'RETRIEVAL_DOCUMENT',
      retryDelaysMs: [0, 0],
      transport: async ({ path, apiKey, body }) => {
        calls.push({ path, apiKey, body });
        return {
          status: 200,
          payload: {
            embeddings: body.requests.map((_, idx) => ({
              values: Array.from({ length: EMBEDDING_DIMENSIONS }, (_, d) => (d === idx % EMBEDDING_DIMENSIONS ? 1 : 0))
            }))
          }
        };
      }
    });

    assert.equal(calls.length, 1);
    assert.match(calls[0].path, /gemini-embedding-001:batchEmbedContents$/);
    assert.doesNotMatch(calls[0].path, /fake-test-key/);
    assert.equal(calls[0].apiKey, 'fake-test-key');
    assert.equal(calls[0].body.requests.length, 2);
    assert.equal(calls[0].body.requests[0].outputDimensionality, EMBEDDING_DIMENSIONS);
    assert.equal(calls[0].body.requests[0].taskType, 'RETRIEVAL_DOCUMENT');
    assert.equal(vectors.length, 2);
    assert.equal(vectors[0].length, EMBEDDING_DIMENSIONS);
  } finally {
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});

test('embeddingService retries transient connect timeouts and 503 errors with backoff, not 400 errors', async () => {
  const prevKey = process.env.GEMINI_API_KEY;
  try {
    process.env.GEMINI_API_KEY = 'fake-test-key';
    let attempt = 0;
    const vectors = await embedTexts(['Retry query'], {
      taskType: 'RETRIEVAL_QUERY',
      retryDelaysMs: [1, 1],
      transport: async ({ body }) => {
        attempt += 1;
        if (attempt === 1) {
          const err = new Error('Connect Timeout Error');
          err.code = 'UND_ERR_CONNECT_TIMEOUT';
          throw err;
        }
        if (attempt === 2) {
          return { status: 503, payload: { error: { message: 'Service temporarily unavailable' } } };
        }
        return {
          status: 200,
          payload: {
            embeddings: body.requests.map(() => ({
              values: new Array(EMBEDDING_DIMENSIONS).fill(0.25)
            }))
          }
        };
      }
    });
    assert.equal(attempt, 3);
    assert.equal(vectors.length, 1);
    assert.equal(vectors[0].length, EMBEDDING_DIMENSIONS);

    let badAttempt = 0;
    await assert.rejects(
      () => embedTexts(['Bad request'], {
        retryDelaysMs: [1, 1],
        transport: async () => {
          badAttempt += 1;
          return { status: 400, payload: { error: { message: 'Invalid input' } } };
        }
      }),
      /Invalid input/
    );
    assert.equal(badAttempt, 1);
  } finally {
    if (prevKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prevKey;
  }
});

test('FaqService reloads and matches questions using Gemini embeddings without TensorFlow', async () => {
  const embedder = async texts => texts.map(raw => {
    const vector = new Array(EMBEDDING_DIMENSIONS).fill(0);
    if (raw.toLowerCase().includes('reset') || raw.toLowerCase().includes('password')) {
      vector[0] = 1;
    } else {
      vector[1] = 1;
    }
    return vector;
  });

  const service = new FaqService(embedder, null);
  await service.reloadFromRows([
    { question: 'How do I reset my password?', answer: 'Click Forgot Password.', category: 'Account' },
    { question: 'What are support hours?', answer: '9am to 5pm.', category: 'Support' }
  ]);

  const matched = await service.matchQuestion('I need to reset my password', 'user-1', 70);
  assert.equal(matched.matched, true);
  assert.equal(matched.confidence, 100);
  assert.equal(matched.answer, 'Click Forgot Password.');
  assert.equal(matched.category, 'Account');
});

test('SummarizationService summarizes conversations with injected Gemini-compatible embedder', async () => {
  const embedder = async texts => texts.map((_, index) => {
    const vector = new Array(EMBEDDING_DIMENSIONS).fill(0);
    vector[index % 4] = 1;
    return vector;
  });

  const service = new SummarizationService(embedder);
  const result = await service.summarizeMessages([
    { role: 'user', content: 'We decided to migrate embeddings to Gemini.' },
    { role: 'assistant', content: 'Next step: run the migration tests.' }
  ]);
  assert.equal(result.method, 'local-extractive');
  assert.ok(result.mainTopic);
  assert.ok(result.decisions.length >= 1);
  assert.ok(result.actionItems.length >= 1);
});

test('DocumentService.migrateLegacyEmbeddings updates 512-dim chunks to 768-dim in place', async () => {
  const rows = [
    { id: 1, content: 'Legacy chunk content one.', embedding: new Array(512).fill(0.1) },
    { id: 2, content: 'Already migrated chunk.', embedding: new Array(768).fill(0.2) }
  ];
  const updates = [];

  const mockDb = {
    async query(sql, params) {
      if (sql.includes('WHERE array_length(embedding, 1) IS DISTINCT FROM $1')) {
        const legacy = rows.filter(row => row.embedding.length !== params[0]);
        return { rowCount: legacy.length, rows: legacy.map(({ id, content }) => ({ id, content })) };
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
    async connect() {
      return {
        async query(sql, params) {
          if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return {};
          if (sql.includes('UPDATE document_chunks SET embedding = $1 WHERE id = $2')) {
            updates.push({ id: params[1], dims: params[0].length });
            const target = rows.find(row => row.id === params[1]);
            target.embedding = params[0];
            return { rowCount: 1 };
          }
          throw new Error(`Unexpected tx query: ${sql}`);
        },
        release() {}
      };
    }
  };

  const embedder = async texts => texts.map(() => new Array(EMBEDDING_DIMENSIONS).fill(0.5));
  const service = new DocumentService(mockDb, embedder);
  const firstRun = await service.migrateLegacyEmbeddings();
  assert.equal(firstRun.migratedCount, 1);
  assert.deepEqual(updates, [{ id: 1, dims: 768 }]);

  const secondRun = await service.migrateLegacyEmbeddings();
  assert.equal(secondRun.migratedCount, 0);
});

test('DocumentService.answerQuestion maps transient embedding timeouts to HTTP 503', async () => {
  const mockDb = {
    async query(sql) {
      if (sql.includes('SELECT id, filename, status')) {
        return { rowCount: 1, rows: [{ id: 'doc-1', filename: 'file.pdf', status: 'ready', processingError: null }] };
      }
      if (sql.includes('FROM document_chunks c')) {
        return {
          rowCount: 1,
          rows: [{
            chunkIndex: 0,
            pageNumber: 1,
            content: 'Sample text',
            embedding: new Array(EMBEDDING_DIMENSIONS).fill(0.1)
          }]
        };
      }
      throw new Error(`Unexpected SQL: ${sql}`);
    }
  };
  const failingEmbedder = async () => {
    throw new EmbeddingServiceError('Connect timeout', { code: 'UND_ERR_CONNECT_TIMEOUT', isTransient: true });
  };

  const service = new DocumentService(mockDb, failingEmbedder);
  await assert.rejects(
    () => service.answerQuestion('user-a', 'doc-1', 'What does this say?'),
    error => error.status === 503 && /temporarily unreachable/i.test(error.message)
  );
});
