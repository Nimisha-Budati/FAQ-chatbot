import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import supertest from 'supertest';
import { DocumentService, chunkPageText } from '../services/documentService.js';
import { createDocumentsRouter } from '../routes/documents.js';
import { createVerifyToken } from '../middleware/authMiddleware.js';

const SECRET = 'test-secret-at-least-32-characters-long';

const buildPdfBuffer = (pagesText = ['PostgreSQL stores vector embeddings for document retrieval.']) => {
  const pageCount = pagesText.length;
  const objects = ['1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n'];
  const kids = [];
  const pageObjects = [];
  const contentObjects = [];
  let nextId = 3;
  const fontId = 3 + pageCount * 2;

  for (let i = 0; i < pageCount; i += 1) {
    const pageId = nextId;
    nextId += 1;
    const contentId = nextId;
    nextId += 1;
    kids.push(`${pageId} 0 R`);

    const rawText = pagesText[i] || '';
    const escaped = rawText.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    const stream = rawText ? `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET` : '';
    pageObjects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contentId} 0 R /Resources << /Font << /F1 ${fontId} 0 R >> >> >>\nendobj\n`
    );
    contentObjects.push(
      `${contentId} 0 obj\n<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream\nendobj\n`
    );
  }

  objects.push(`2 0 obj\n<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pageCount} >>\nendobj\n`);
  for (let i = 0; i < pageCount; i += 1) {
    objects.push(pageObjects[i], contentObjects[i]);
  }
  objects.push(`${fontId} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n`);

  let body = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, 'latin1'));
    body += obj;
  }
  const xrefOffset = Buffer.byteLength(body, 'latin1');
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    body += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(body, 'latin1');
};

const createDocumentDatabase = () => {
  const documents = new Map();
  const chunksByDoc = new Map();

  const formatRow = doc => ({
    id: doc.id,
    filename: doc.filename,
    fileSize: doc.file_size,
    pageCount: doc.page_count,
    chunkCount: doc.chunk_count,
    status: doc.status,
    processingError: doc.processing_error,
    createdAt: doc.created_at
  });

  return {
    documents,
    chunksByDoc,
    async query(sql, params) {
      if (sql.includes('SELECT id, filename, file_size') && sql.includes('WHERE id = $1 AND user_id = $2')) {
        const doc = documents.get(params[0]);
        if (!doc || doc.user_id !== params[1]) return { rowCount: 0, rows: [] };
        return { rowCount: 1, rows: [formatRow(doc)] };
      }

      if (sql.includes('SELECT id, filename, file_size')) {
        const [userId, search] = params;
        const rows = [...documents.values()]
          .filter(doc => doc.user_id === userId && (
            !search
            || doc.filename.toLowerCase().includes(search.toLowerCase())
            || doc.extracted_text.toLowerCase().includes(search.toLowerCase())
          ))
          .sort((a, b) => b.created_at.localeCompare(a.created_at) || a.id.localeCompare(b.id))
          .map(formatRow);
        return { rowCount: rows.length, rows };
      }

      if (sql.includes('SELECT id, status FROM documents WHERE user_id = $1 AND file_hash = $2')) {
        const found = [...documents.values()].find(
          doc => doc.user_id === params[0] && doc.file_hash === params[1]
        );
        return { rowCount: found ? 1 : 0, rows: found ? [{ id: found.id, status: found.status }] : [] };
      }

      if (sql.includes('INSERT INTO documents')) {
        const [id, userId, filename, fileHash, fileSize, pageCount, extractedText] = params;
        const duplicate = [...documents.values()].find(
          doc => doc.user_id === userId && doc.file_hash === fileHash
        );
        if (duplicate) {
          const err = new Error('duplicate');
          err.code = '23505';
          throw err;
        }
        documents.set(id, {
          id,
          user_id: userId,
          filename,
          file_hash: fileHash,
          file_size: fileSize,
          page_count: pageCount,
          chunk_count: 0,
          extracted_text: extractedText,
          status: 'processing',
          processing_error: null,
          created_at: new Date().toISOString()
        });
        return { rowCount: 1, rows: [] };
      }

      if (sql.includes("SET status = 'failed'")) {
        const [id, processingError] = params;
        const doc = documents.get(id);
        if (!doc) return { rowCount: 0, rows: [] };
        doc.status = 'failed';
        doc.processing_error = processingError;
        return { rowCount: 1, rows: [] };
      }

      if (sql.includes('SELECT id, filename, status, processing_error')) {
        const doc = documents.get(params[0]);
        if (!doc || doc.user_id !== params[1]) return { rowCount: 0, rows: [] };
        return {
          rowCount: 1,
          rows: [{
            id: doc.id,
            filename: doc.filename,
            status: doc.status,
            processingError: doc.processing_error
          }]
        };
      }

      if (sql.includes('FROM document_chunks c')) {
        const doc = documents.get(params[0]);
        if (!doc || doc.user_id !== params[1]) return { rowCount: 0, rows: [] };
        const rows = (chunksByDoc.get(params[0]) || []).map(chunk => ({
          chunkIndex: chunk.chunk_index,
          pageNumber: chunk.page_number,
          content: chunk.content,
          embedding: chunk.embedding
        }));
        return { rowCount: rows.length, rows };
      }

      if (sql.includes('DELETE FROM documents WHERE id = $1 AND user_id = $2')) {
        const doc = documents.get(params[0]);
        if (!doc || doc.user_id !== params[1]) return { rowCount: 0, rows: [] };
        documents.delete(params[0]);
        chunksByDoc.delete(params[0]);
        return { rowCount: 1, rows: [{ id: doc.id }] };
      }

      throw new Error(`Unexpected SQL in documents test: ${sql}`);
    },
    async connect() {
      return {
        async query(sql, params) {
          if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return {};
          if (sql.includes('SELECT id FROM documents WHERE id = $1 FOR UPDATE')) {
            const doc = documents.get(params[0]);
            return { rowCount: doc ? 1 : 0, rows: doc ? [{ id: doc.id }] : [] };
          }
          if (sql.includes('INSERT INTO document_chunks')) {
            const docId = params[0];
            if (!documents.has(docId)) {
              const err = new Error('fk violation');
              err.code = '23503';
              throw err;
            }
            const list = chunksByDoc.get(docId) || [];
            for (let i = 0; i < params.length; i += 5) {
              list.push({
                document_id: params[i],
                chunk_index: params[i + 1],
                page_number: params[i + 2],
                content: params[i + 3],
                embedding: params[i + 4]
              });
            }
            chunksByDoc.set(docId, list);
            return { rowCount: params.length / 5 };
          }
          if (sql.includes("SET chunk_count = $2, status = 'ready'")) {
            const [id, chunkCount] = params;
            const doc = documents.get(id);
            if (!doc) return { rowCount: 0, rows: [] };
            doc.chunk_count = chunkCount;
            doc.status = 'ready';
            doc.processing_error = null;
            return { rowCount: 1, rows: [] };
          }
          throw new Error(`Unexpected transaction SQL in documents test: ${sql}`);
        },
        release() {}
      };
    }
  };
};

const createDeterministicModelLoader = ({ delayMs = 0, shouldFail = false, waitGate = null } = {}) => {
  const stats = { loaderCalls: 0, embedCalls: 0, embeddedTexts: [], taskTypes: [] };
  const loader = async (texts, options = {}) => {
    stats.loaderCalls += 1;
    if (shouldFail) {
      throw new Error('Gemini embedding unavailable');
    }
    stats.embedCalls += 1;
    stats.embeddedTexts.push(...texts);
    stats.taskTypes.push(options.taskType);
    if (waitGate) {
      await waitGate();
    }
    if (delayMs > 0) {
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
    return texts.map(raw => {
      const text = String(raw || '').toLowerCase();
      const vector = new Array(768).fill(0);
      if (text.includes('unrelated')) {
        vector[1] = 1;
      } else if (text.includes('billing') || text.includes('invoice')) {
        vector[2] = 1;
      } else {
        vector[0] = 1;
      }
      return vector;
    });
  };
  return { loader, stats };
};

const createTestApp = ({
  database = createDocumentDatabase(),
  modelLoader,
  generator = null,
  useJwtAuth = false
} = {}) => {
  const defaultModel = createDeterministicModelLoader();
  const service = new DocumentService(database, modelLoader || defaultModel.loader, generator);
  const noopLimiter = (req, res, next) => next();
  const app = express();
  app.use(express.json());

  if (useJwtAuth) {
    const verifyToken = createVerifyToken(async (sql, params) => {
      if (sql.includes('revoked_tokens')) return { rowCount: 0, rows: [] };
      if (params[0] === 'user-a' || params[0] === 'user-b') {
        return { rowCount: 1, rows: [{ id: params[0], role: 'user' }] };
      }
      return { rowCount: 0, rows: [] };
    }, () => SECRET);
    app.use('/api/documents', verifyToken);
  } else {
    app.use((req, res, next) => {
      if (req.headers['x-test-user']) {
        req.user = { userId: req.headers['x-test-user'] };
      }
      next();
    });
  }

  app.use('/api/documents', createDocumentsRouter({
    service,
    readLimiter: noopLimiter,
    uploadLimiter: noopLimiter
  }));
  return { app, database, service, stats: defaultModel.stats };
};

test('chunkPageText splits multi-page text and avoids tiny redundant tail chunks', () => {
  const longSentence = 'Semantic search compares vector embeddings accurately. '.repeat(35);
  const tailBoundaryText = `${'A'.repeat(1200)} ${'B'.repeat(40)}`;
  const chunks = chunkPageText([
    { pageNumber: 1, text: longSentence },
    { pageNumber: 2, text: '   ' },
    { pageNumber: 3, text: 'Short final page.' },
    { pageNumber: 4, text: tailBoundaryText }
  ]);

  assert.ok(chunks.length >= 4);
  assert.equal(chunks[0].index, 0);
  assert.equal(chunks[0].pageNumber, 1);
  assert.equal(chunks[chunks.length - 2].pageNumber, 3);
  assert.equal(chunks[chunks.length - 2].content, 'Short final page.');
  assert.equal(chunks[chunks.length - 1].pageNumber, 4);
  assert.equal(chunks[chunks.length - 1].content, tailBoundaryText);
  for (let i = 0; i < chunks.length; i += 1) {
    assert.equal(chunks[i].index, i);
  }
});

test('document routes require authentication via router guard and JWT middleware', async () => {
  const { app: headerApp } = createTestApp();
  let res = await supertest(headerApp).get('/api/documents');
  assert.equal(res.status, 401);

  const { app: jwtApp } = createTestApp({ useJwtAuth: true });
  res = await supertest(jwtApp).get('/api/documents');
  assert.equal(res.status, 401);

  res = await supertest(jwtApp)
    .get('/api/documents')
    .set('Authorization', 'Bearer invalid-token');
  assert.equal(res.status, 401);

  const validToken = jwt.sign(
    { userId: 'user-a', role: 'user', name: 'Alice' },
    SECRET,
    { expiresIn: '1h', jwtid: 'doc-jti-1', issuer: 'faq-chatbot' }
  );
  res = await supertest(jwtApp)
    .get('/api/documents')
    .set('Authorization', `Bearer ${validToken}`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, []);
});

test('upload returns immediately as processing, blocks premature Q&A, then completes async indexing', async () => {
  let releaseGate;
  const gatePromise = new Promise(resolve => { releaseGate = resolve; });
  let shouldGate = true;
  const { loader, stats } = createDeterministicModelLoader({
    waitGate: () => {
      if (!shouldGate) return Promise.resolve();
      shouldGate = false;
      return gatePromise;
    }
  });
  const { app, service } = createTestApp({ modelLoader: loader });
  const pdfBuffer = buildPdfBuffer([
    'PostgreSQL stores vector embeddings for document retrieval.',
    'Billing invoices are generated monthly.'
  ]);

  const uploadRes = await supertest(app)
    .post('/api/documents')
    .set('x-test-user', 'user-a')
    .attach('file', pdfBuffer, '../guide.pdf');
  assert.equal(uploadRes.status, 201);
  assert.equal(uploadRes.body.filename, 'guide.pdf');
  assert.equal(uploadRes.body.pageCount, 2);
  assert.equal(uploadRes.body.chunkCount, 0);
  assert.equal(uploadRes.body.status, 'processing');
  const documentId = uploadRes.body.id;

  // Duplicate upload while processing is rejected cleanly
  const dupWhileProcessing = await supertest(app)
    .post('/api/documents')
    .set('x-test-user', 'user-a')
    .attach('file', pdfBuffer, 'guide-copy.pdf');
  assert.equal(dupWhileProcessing.status, 409);
  assert.match(dupWhileProcessing.body.error, /currently being processed/);

  // Asking a question while processing returns 409 without running model.embed
  const askWhileProcessing = await supertest(app)
    .post(`/api/documents/${documentId}/ask`)
    .set('x-test-user', 'user-a')
    .send({ question: 'How are embeddings stored?' });
  assert.equal(askWhileProcessing.status, 409);
  assert.match(askWhileProcessing.body.error, /still being processed/i);

  // Release background indexing and wait for completion
  releaseGate();
  await service.waitForProcessing(documentId);

  // Single-document status endpoint reports ready
  const statusRes = await supertest(app)
    .get(`/api/documents/${documentId}`)
    .set('x-test-user', 'user-a');
  assert.equal(statusRes.status, 200);
  assert.equal(statusRes.body.status, 'ready');
  assert.equal(statusRes.body.chunkCount, 2);

  // Question answering cites exact page and reuses cached query embedding on repeat calls
  const embedCallsBeforeAsk = stats.embedCalls;
  const askRes = await supertest(app)
    .post(`/api/documents/${documentId}/ask`)
    .set('x-test-user', 'user-a')
    .send({ question: 'Tell me about billing invoices' });
  assert.equal(askRes.status, 200);
  assert.equal(askRes.body.answered, true);
  assert.match(askRes.body.answer, /Billing invoices/);
  assert.equal(askRes.body.sources[0].pageNumber, 2);
  assert.equal(stats.embedCalls, embedCallsBeforeAsk + 1);

  const repeatAskRes = await supertest(app)
    .post(`/api/documents/${documentId}/ask`)
    .set('x-test-user', 'user-a')
    .send({ question: 'Tell me about billing invoices' });
  assert.equal(repeatAskRes.status, 200);
  assert.equal(stats.embedCalls, embedCallsBeforeAsk + 1);

  // Unrelated question returns answered: false
  const unrelatedRes = await supertest(app)
    .post(`/api/documents/${documentId}/ask`)
    .set('x-test-user', 'user-a')
    .send({ question: 'Completely unrelated topic?' });
  assert.equal(unrelatedRes.status, 200);
  assert.equal(unrelatedRes.body.answered, false);
  assert.deepEqual(unrelatedRes.body.sources, []);
});

test('multi-page PDFs deduplicate identical chunks and multiple concurrent uploads complete cleanly', async () => {
  const { loader, stats } = createDeterministicModelLoader({ delayMs: 15 });
  const { app, service } = createTestApp({ modelLoader: loader });

  const repeatedPage = 'Repeated header and footer policy notice across pages.';
  const eightPagePdf = buildPdfBuffer([
    repeatedPage,
    repeatedPage,
    'Page three discusses vector indexing.',
    repeatedPage,
    'Page five explains rate limiting.',
    repeatedPage,
    'Page seven covers JWT validation.',
    'Page eight summarizes billing.'
  ]);
  const secondPdf = buildPdfBuffer(['Second PDF unique content about backups.']);

  const [up1, up2] = await Promise.all([
    supertest(app).post('/api/documents').set('x-test-user', 'user-a').attach('file', eightPagePdf, 'handbook.pdf'),
    supertest(app).post('/api/documents').set('x-test-user', 'user-a').attach('file', secondPdf, 'backups.pdf')
  ]);
  assert.equal(up1.status, 201);
  assert.equal(up2.status, 201);

  await service.waitForAllProcessing();

  const listRes = await supertest(app).get('/api/documents').set('x-test-user', 'user-a');
  assert.equal(listRes.status, 200);
  assert.equal(listRes.body.length, 2);
  assert.ok(listRes.body.every(doc => doc.status === 'ready'));

  // 8 pages + 1 page = 9 chunks, but repeatedPage (4 occurrences) was only embedded once
  const uniqueEmbeddedCount = new Set(stats.embeddedTexts).size;
  assert.equal(stats.embeddedTexts.length, uniqueEmbeddedCount);
  assert.equal(uniqueEmbeddedCount, 6);
});

test('upload validation handles non-PDF, invalid PDF, scanned PDF, and background processing failure', async () => {
  const { app: normalApp } = createTestApp();

  let res = await supertest(normalApp)
    .post('/api/documents')
    .set('x-test-user', 'user-a');
  assert.equal(res.status, 400);

  res = await supertest(normalApp)
    .post('/api/documents')
    .set('x-test-user', 'user-a')
    .attach('file', Buffer.from('plain text'), 'notes.txt');
  assert.equal(res.status, 415);

  res = await supertest(normalApp)
    .post('/api/documents')
    .set('x-test-user', 'user-a')
    .attach('file', Buffer.from('not really a pdf'), 'fake.pdf');
  assert.equal(res.status, 415);

  // Scanned/image-only PDF (valid PDF structure with no text stream)
  const scannedPdf = buildPdfBuffer(['']);
  res = await supertest(normalApp)
    .post('/api/documents')
    .set('x-test-user', 'user-a')
    .attach('file', scannedPdf, 'scanned.pdf');
  assert.equal(res.status, 422);
  assert.match(res.body.error, /OCR/i);

  // Background model failure transitions document to failed status
  const { loader: failingLoader } = createDeterministicModelLoader({ shouldFail: true });
  const { app: failApp, service: failService } = createTestApp({ modelLoader: failingLoader });
  const validPdf = buildPdfBuffer(['Content that triggers background failure.']);

  const uploadRes = await supertest(failApp)
    .post('/api/documents')
    .set('x-test-user', 'user-a')
    .attach('file', validPdf, 'fail.pdf');
  assert.equal(uploadRes.status, 201);
  await failService.waitForProcessing(uploadRes.body.id);

  const statusRes = await supertest(failApp)
    .get(`/api/documents/${uploadRes.body.id}`)
    .set('x-test-user', 'user-a');
  assert.equal(statusRes.status, 200);
  assert.equal(statusRes.body.status, 'failed');
  assert.ok(statusRes.body.processingError);

  const askFailed = await supertest(failApp)
    .post(`/api/documents/${uploadRes.body.id}/ask`)
    .set('x-test-user', 'user-a')
    .send({ question: 'Anything?' });
  assert.equal(askFailed.status, 422);
});

test('deleting a document during processing cancels indexing cleanly without orphaned chunks', async () => {
  let releaseGate;
  const gatePromise = new Promise(resolve => { releaseGate = resolve; });
  const { loader } = createDeterministicModelLoader({ waitGate: () => gatePromise });
  const { app, database, service } = createTestApp({ modelLoader: loader });
  const pdfBuffer = buildPdfBuffer(['Page one.', 'Page two.']);

  const uploadRes = await supertest(app)
    .post('/api/documents')
    .set('x-test-user', 'user-a')
    .attach('file', pdfBuffer, 'cancel-me.pdf');
  assert.equal(uploadRes.status, 201);
  const docId = uploadRes.body.id;

  const delRes = await supertest(app)
    .delete(`/api/documents/${docId}`)
    .set('x-test-user', 'user-a');
  assert.equal(delRes.status, 200);
  assert.deepEqual(delRes.body, { success: true });

  releaseGate();
  await service.waitForProcessing(docId);

  assert.equal(database.documents.has(docId), false);
  assert.equal(database.chunksByDoc.has(docId), false);
});

test('document routes enforce per-user ownership isolation and deletion after ready', async () => {
  const { app, service } = createTestApp();
  const pdfBuffer = buildPdfBuffer(['Confidential user A policy details.']);

  const upload = await supertest(app)
    .post('/api/documents')
    .set('x-test-user', 'user-a')
    .attach('file', pdfBuffer, 'policy.pdf');
  assert.equal(upload.status, 201);
  const docId = upload.body.id;
  await service.waitForProcessing(docId);

  // User B cannot list, inspect status, ask, or delete User A's document
  let res = await supertest(app)
    .get('/api/documents')
    .set('x-test-user', 'user-b');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body, []);

  res = await supertest(app)
    .get(`/api/documents/${docId}`)
    .set('x-test-user', 'user-b');
  assert.equal(res.status, 404);

  res = await supertest(app)
    .post(`/api/documents/${docId}/ask`)
    .set('x-test-user', 'user-b')
    .send({ question: 'What is the policy?' });
  assert.equal(res.status, 404);

  res = await supertest(app)
    .delete(`/api/documents/${docId}`)
    .set('x-test-user', 'user-b');
  assert.equal(res.status, 404);

  // User B CAN upload the same PDF independently
  const userBUpload = await supertest(app)
    .post('/api/documents')
    .set('x-test-user', 'user-b')
    .attach('file', pdfBuffer, 'policy.pdf');
  assert.equal(userBUpload.status, 201);
  assert.notEqual(userBUpload.body.id, docId);
  await service.waitForProcessing(userBUpload.body.id);

  // User A can delete their ready document
  res = await supertest(app)
    .delete(`/api/documents/${docId}`)
    .set('x-test-user', 'user-a');
  assert.equal(res.status, 200);

  res = await supertest(app)
    .delete(`/api/documents/${docId}`)
    .set('x-test-user', 'user-a');
  assert.equal(res.status, 404);
});

test('document routes return generic 500 error on unexpected database failures', async () => {
  const { app } = createTestApp({
    database: {
      async query() {
        throw new Error('sensitive internal postgres detail');
      }
    }
  });

  const res = await supertest(app)
    .get('/api/documents')
    .set('x-test-user', 'user-a');
  assert.equal(res.status, 500);
  assert.deepEqual(res.body, { error: 'Could not load your documents.' });
  assert.doesNotMatch(JSON.stringify(res.body), /sensitive internal postgres detail/);
});
