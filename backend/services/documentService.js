import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { pool } from '../db.js';
import {
  EMBEDDING_DIMENSIONS,
  EmbeddingServiceError,
  cosineSimilarity,
  embedTexts
} from './embeddingService.js';
import { geminiService } from './geminiService.js';
import { buildDocumentRagPrompt, parseDocumentRagResponse } from './ragContextService.js';

const STANDARD_FONT_DATA_PATH = fileURLToPath(
  new URL('../node_modules/pdfjs-dist/standard_fonts/', import.meta.url)
);

const MAX_DOCUMENT_PAGES = 300;
const MAX_EXTRACTED_CHARACTERS = 1500000;
const MAX_DOCUMENT_CHUNKS = 1500;
const CHUNK_SIZE = 1200;
const CHUNK_OVERLAP = 180;
const MIN_TAIL_CHUNK_SIZE = 90;
const EMBEDDING_BATCH_SIZE = 50;
const BACKGROUND_START_DELAY_MS = 25;
const MAX_EMBEDDING_CACHE_ENTRIES = 500;
const MAX_DOCUMENT_CHUNKS_CACHE = 20;
const MIN_SIMILARITY = 0.56;
const MAX_SOURCES = 4;

const yieldToEventLoop = () => new Promise(resolve => setTimeout(resolve, 0));

export class DocumentServiceError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'DocumentServiceError';
    this.status = status;
  }
}

export const chunkPageText = (pages) => {
  const chunks = [];
  for (const page of pages) {
    const text = page.text
      .replace(/\r/g, '')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    let start = 0;

    while (start < text.length) {
      let end = Math.min(start + CHUNK_SIZE, text.length);
      if (end < text.length) {
        if (text.length - end <= MIN_TAIL_CHUNK_SIZE) {
          end = text.length;
        } else {
          const preferredBoundary = Math.floor(start + CHUNK_SIZE * 0.6);
          const sentenceBoundary = text.lastIndexOf('. ', end);
          const wordBoundary = text.lastIndexOf(' ', end);
          const boundary = sentenceBoundary >= preferredBoundary
            ? sentenceBoundary + 1
            : wordBoundary >= preferredBoundary
              ? wordBoundary
              : end;
          end = boundary;
        }
      }

      const content = text.slice(start, end).trim();
      if (content) {
        chunks.push({
          index: chunks.length,
          pageNumber: page.pageNumber,
          content
        });
      }

      if (end >= text.length) break;
      start = Math.max(start + 1, end - CHUNK_OVERLAP);
    }
  }
  return chunks;
};

const extractPdfPages = async buffer => {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new DocumentServiceError(400, 'A non-empty PDF file is required.');
  }
  if (!buffer.subarray(0, 1024).toString('latin1').includes('%PDF-')) {
    throw new DocumentServiceError(415, 'The uploaded file is not a valid PDF.');
  }

  let document;
  try {
    const loadingTask = getDocument({
      data: new Uint8Array(buffer),
      isEvalSupported: false,
      verbosity: 0,
      standardFontDataUrl: STANDARD_FONT_DATA_PATH
    });
    document = await loadingTask.promise;
    if (document.numPages > MAX_DOCUMENT_PAGES) {
      throw new DocumentServiceError(
        413,
        `PDFs may contain at most ${MAX_DOCUMENT_PAGES} pages.`
      );
    }

    const pages = [];
    let extractedCharacters = 0;
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      try {
        const content = await page.getTextContent();
        const text = content.items
          .filter(item => typeof item.str === 'string')
          .map(item => `${item.str}${item.hasEOL ? '\n' : ' '}`)
          .join('')
          .replace(/\u0000/g, '')
          .replace(/[ \t]+\n/g, '\n')
          .replace(/\n{3,}/g, '\n\n')
          .trim();
        extractedCharacters += text.length;
        if (extractedCharacters > MAX_EXTRACTED_CHARACTERS) {
          throw new DocumentServiceError(
            413,
            `Extracted PDF text may not exceed ${MAX_EXTRACTED_CHARACTERS.toLocaleString()} characters.`
          );
        }
        pages.push({ pageNumber, text });
      } finally {
        page.cleanup();
      }
    }

    if (!pages.some(page => page.text)) {
      throw new DocumentServiceError(
        422,
        'This PDF contains no extractable text. Scanned or image-only PDFs require OCR and are not supported.'
      );
    }
    return pages;
  } catch (error) {
    if (error instanceof DocumentServiceError) throw error;
    console.error('PDF text extraction failed:', error);
    throw new DocumentServiceError(422, 'Could not read this PDF. It may be damaged, encrypted, or image-only.');
  } finally {
    if (document) await document.destroy();
  }
};

export class DocumentService {
  constructor(database = pool, embedder = embedTexts, generator = geminiService) {
    this.database = database;
    this.embedder = embedder;
    this.generator = generator;
    this.embeddingCache = new Map();
    this.documentChunksCache = new Map();
    this.processingJobs = new Map();
    this.activeDocumentIds = new Set();
    this.cancelledDocumentIds = new Set();
  }

  getCachedEmbedding(text, prefix = 'doc') {
    const normalized = text.trim();
    if (!normalized) return null;
    const key = `${prefix}:${normalized}`;
    if (!this.embeddingCache.has(key)) return null;
    const cached = this.embeddingCache.get(key);
    this.embeddingCache.delete(key);
    this.embeddingCache.set(key, cached);
    return cached;
  }

  setCachedEmbedding(text, embedding, prefix = 'doc') {
    const normalized = text.trim();
    if (!normalized) return;
    const key = `${prefix}:${normalized}`;
    if (this.embeddingCache.has(key)) {
      this.embeddingCache.delete(key);
    } else if (this.embeddingCache.size >= MAX_EMBEDDING_CACHE_ENTRIES) {
      const oldestKey = this.embeddingCache.keys().next().value;
      if (oldestKey !== undefined) this.embeddingCache.delete(oldestKey);
    }
    this.embeddingCache.set(key, embedding);
  }

  setCachedDocumentChunks(cacheKey, rows) {
    if (this.documentChunksCache.has(cacheKey)) {
      this.documentChunksCache.delete(cacheKey);
    } else if (this.documentChunksCache.size >= MAX_DOCUMENT_CHUNKS_CACHE) {
      const oldestKey = this.documentChunksCache.keys().next().value;
      if (oldestKey !== undefined) this.documentChunksCache.delete(oldestKey);
    }
    this.documentChunksCache.set(cacheKey, rows);
  }

  async listDocuments(userId, search = '') {
    const normalizedSearch = search.trim().slice(0, 100);
    const result = await this.database.query(
      `SELECT id, filename, file_size AS "fileSize", page_count AS "pageCount",
              chunk_count AS "chunkCount", status, processing_error AS "processingError",
              created_at AS "createdAt"
       FROM documents
       WHERE user_id = $1
         AND ($2 = '' OR filename ILIKE $3
           OR to_tsvector('english', extracted_text) @@ plainto_tsquery('english', $2))
       ORDER BY created_at DESC, id`,
      [userId, normalizedSearch, `%${normalizedSearch}%`]
    );
    return result.rows;
  }

  async getDocument(userId, documentId) {
    const result = await this.database.query(
      `SELECT id, filename, file_size AS "fileSize", page_count AS "pageCount",
              chunk_count AS "chunkCount", status, processing_error AS "processingError",
              created_at AS "createdAt"
       FROM documents
       WHERE id = $1 AND user_id = $2`,
      [documentId, userId]
    );
    if (result.rowCount === 0) {
      throw new DocumentServiceError(404, 'Document not found.');
    }
    return result.rows[0];
  }

  async uploadDocument(userId, file) {
    const filename = file.originalname
      .replace(/\\/g, '/')
      .split('/')
      .pop()
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .trim()
      .slice(0, 255);
    if (!filename.toLowerCase().endsWith('.pdf')) {
      throw new DocumentServiceError(415, 'Only PDF files can be uploaded.');
    }

    const fileHash = crypto.createHash('sha256').update(file.buffer).digest('hex');
    const duplicate = await this.database.query(
      'SELECT id, status FROM documents WHERE user_id = $1 AND file_hash = $2',
      [userId, fileHash]
    );
    if (duplicate.rowCount > 0) {
      const existingStatus = duplicate.rows[0].status;
      if (existingStatus === 'processing') {
        throw new DocumentServiceError(409, 'This PDF has already been uploaded and is currently being processed.');
      }
      if (existingStatus === 'failed') {
        throw new DocumentServiceError(409, 'This PDF is already in your library (previous processing failed). Delete it before uploading again.');
      }
      throw new DocumentServiceError(409, 'This PDF has already been uploaded to your library.');
    }

    const pages = await extractPdfPages(file.buffer);
    const extractedText = pages
      .filter(page => page.text)
      .map(page => `[Page ${page.pageNumber}]\n${page.text}`)
      .join('\n\n');
    if (!extractedText.trim()) {
      throw new DocumentServiceError(
        422,
        'This PDF contains no extractable text. Scanned or image-only PDFs require OCR and are not supported.'
      );
    }

    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    try {
      await this.database.query(
        `INSERT INTO documents
           (id, user_id, filename, file_hash, file_size, page_count, chunk_count, extracted_text, status, processing_error)
         VALUES ($1, $2, $3, $4, $5, $6, 0, $7, 'processing', NULL)`,
        [id, userId, filename || 'document.pdf', fileHash, file.size, pages.length, extractedText]
      );
    } catch (error) {
      if (error.code === '23505') {
        throw new DocumentServiceError(409, 'This PDF has already been uploaded to your library.');
      }
      throw error;
    }

    this.scheduleBackgroundProcessing(id, pages);

    return {
      id,
      filename: filename || 'document.pdf',
      fileSize: file.size,
      pageCount: pages.length,
      chunkCount: 0,
      status: 'processing',
      processingError: null,
      createdAt
    };
  }

  scheduleBackgroundProcessing(documentId, pages) {
    if (this.activeDocumentIds.has(documentId) || this.processingJobs.has(documentId)) {
      return this.processingJobs.get(documentId);
    }

    this.activeDocumentIds.add(documentId);
    const job = new Promise(resolve => {
      setTimeout(() => {
        this.processDocumentInBackground(documentId, pages).then(resolve);
      }, BACKGROUND_START_DELAY_MS);
    });
    this.processingJobs.set(documentId, job);
    return job;
  }

  async waitForProcessing(documentId) {
    const job = this.processingJobs.get(documentId);
    if (job) await job;
  }

  async waitForAllProcessing() {
    while (this.processingJobs.size > 0) {
      await Promise.all([...this.processingJobs.values()]);
    }
  }

  async processDocumentInBackground(documentId, pages) {
    try {
      if (this.cancelledDocumentIds.has(documentId)) return;

      const chunks = chunkPageText(pages);
      if (chunks.length === 0) {
        throw new DocumentServiceError(422, 'This PDF contains no text that can be indexed.');
      }
      if (chunks.length > MAX_DOCUMENT_CHUNKS) {
        throw new DocumentServiceError(
          413,
          `This PDF creates too many chunks to index safely (maximum ${MAX_DOCUMENT_CHUNKS}).`
        );
      }

      const embeddings = await this.embedChunks(
        chunks,
        () => this.cancelledDocumentIds.has(documentId)
      );
      if (!embeddings || this.cancelledDocumentIds.has(documentId)) return;

      const client = await this.database.connect();
      try {
        await client.query('BEGIN');
        const exists = await client.query(
          'SELECT id FROM documents WHERE id = $1 FOR UPDATE',
          [documentId]
        );
        if (exists.rowCount === 0 || this.cancelledDocumentIds.has(documentId)) {
          await client.query('ROLLBACK');
          return;
        }

        for (let start = 0; start < chunks.length; start += 100) {
          const batch = chunks.slice(start, start + 100);
          const values = [];
          const placeholders = batch.map((chunk, index) => {
            const offset = index * 5;
            values.push(documentId, chunk.index, chunk.pageNumber, chunk.content, embeddings[start + index]);
            return `($${offset + 1}, $${offset + 2}, $${offset + 3}, $${offset + 4}, $${offset + 5})`;
          });
          await client.query(
            `INSERT INTO document_chunks
               (document_id, chunk_index, page_number, content, embedding)
             VALUES ${placeholders.join(', ')}`,
            values
          );
        }

        await client.query(
          `UPDATE documents
           SET chunk_count = $2, status = 'ready', processing_error = NULL
           WHERE id = $1`,
          [documentId, chunks.length]
        );
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        if (error.code === '23503' || this.cancelledDocumentIds.has(documentId)) {
          return;
        }
        throw error;
      } finally {
        client.release();
      }
    } catch (error) {
      if (this.cancelledDocumentIds.has(documentId)) return;
      const safeMessage = error instanceof DocumentServiceError
        ? error.message
        : error instanceof EmbeddingServiceError && error.isTransient
          ? 'The AI embedding service timed out or was temporarily unreachable. Delete and upload this PDF again.'
          : 'Could not finish indexing this PDF. Please delete and upload it again.';
      console.error(`Background processing failed for document ${documentId}:`, error);
      try {
        await this.database.query(
          `UPDATE documents
           SET status = 'failed', processing_error = $2
           WHERE id = $1`,
          [documentId, safeMessage]
        );
      } catch (updateError) {
        console.error(`Could not record processing failure for document ${documentId}:`, updateError);
      }
    } finally {
      this.activeDocumentIds.delete(documentId);
      this.cancelledDocumentIds.delete(documentId);
      this.processingJobs.delete(documentId);
    }
  }

  async embedChunks(chunks, isCancelled = () => false) {
    const resolvedEmbeddings = new Array(chunks.length);
    const uncachedIndicesByText = new Map();

    for (let index = 0; index < chunks.length; index += 1) {
      const text = chunks[index].content.trim();
      if (!text) continue;
      const cached = this.getCachedEmbedding(text, 'doc');
      if (cached) {
        resolvedEmbeddings[index] = cached;
        continue;
      }
      let indices = uncachedIndicesByText.get(text);
      if (!indices) {
        indices = [];
        uncachedIndicesByText.set(text, indices);
      }
      indices.push(index);
    }

    const uniqueTexts = [...uncachedIndicesByText.keys()];
    if (uniqueTexts.length === 0) return resolvedEmbeddings;

    for (let start = 0; start < uniqueTexts.length; start += EMBEDDING_BATCH_SIZE) {
      if (isCancelled()) return null;
      const batchTexts = uniqueTexts.slice(start, start + EMBEDDING_BATCH_SIZE);
      const vectors = await this.embedder(batchTexts, { taskType: 'RETRIEVAL_DOCUMENT' });
      if (!Array.isArray(vectors) || vectors.length !== batchTexts.length) {
        throw new Error('Unexpected document embedding count returned by Gemini API.');
      }
      for (let batchIndex = 0; batchIndex < batchTexts.length; batchIndex += 1) {
        const vector = vectors[batchIndex];
        if (!Array.isArray(vector) || vector.length !== EMBEDDING_DIMENSIONS) {
          throw new Error(`Unexpected document embedding dimensions: ${vector?.length ?? 0}`);
        }
        const text = batchTexts[batchIndex];
        this.setCachedEmbedding(text, vector, 'doc');
        for (const targetIndex of uncachedIndicesByText.get(text)) {
          resolvedEmbeddings[targetIndex] = vector;
        }
      }
      if (start + EMBEDDING_BATCH_SIZE < uniqueTexts.length) {
        await yieldToEventLoop();
      }
    }
    return resolvedEmbeddings;
  }

  async embedQuery(question) {
    const cached = this.getCachedEmbedding(question, 'query');
    if (cached) return cached;

    let vectors;
    try {
      vectors = await this.embedder([question], { taskType: 'RETRIEVAL_QUERY' });
    } catch (error) {
      if (error instanceof EmbeddingServiceError && error.isTransient) {
        throw new DocumentServiceError(
          503,
          'The AI embedding service timed out or is temporarily unreachable. Please try again shortly.'
        );
      }
      throw error;
    }

    const queryEmbedding = vectors?.[0];
    if (!Array.isArray(queryEmbedding) || queryEmbedding.length !== EMBEDDING_DIMENSIONS) {
      throw new Error(`Unexpected question embedding dimensions: ${queryEmbedding?.length ?? 0}`);
    }
    this.setCachedEmbedding(question, queryEmbedding, 'query');
    return queryEmbedding;
  }

  async migrateLegacyEmbeddings() {
    const legacyRows = await this.database.query(
      `SELECT id, content
       FROM document_chunks
       WHERE array_length(embedding, 1) IS DISTINCT FROM $1
       ORDER BY id`,
      [EMBEDDING_DIMENSIONS]
    );
    if (legacyRows.rowCount === 0) {
      return { migratedCount: 0 };
    }

    const chunks = legacyRows.rows.map(row => ({ content: row.content }));
    const embeddings = await this.embedChunks(chunks);
    const client = await this.database.connect();
    try {
      await client.query('BEGIN');
      for (let index = 0; index < legacyRows.rows.length; index += 1) {
        await client.query(
          'UPDATE document_chunks SET embedding = $1 WHERE id = $2',
          [embeddings[index], legacyRows.rows[index].id]
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    this.documentChunksCache.clear();
    console.log(`✅ Migrated ${legacyRows.rowCount} existing document chunk(s) to ${EMBEDDING_DIMENSIONS}-dim Gemini embeddings.`);
    return { migratedCount: legacyRows.rowCount };
  }

  async selectRelevantChunks(docFilename, chunkRows, queryText) {
    const queryEmbedding = await this.embedQuery(queryText);
    return chunkRows
      .map(chunk => ({
        filename: docFilename,
        pageNumber: chunk.pageNumber,
        chunkIndex: chunk.chunkIndex,
        excerpt: chunk.content,
        similarity: cosineSimilarity(queryEmbedding, chunk.embedding)
      }))
      .filter(source => source.similarity >= MIN_SIMILARITY)
      .sort((left, right) => right.similarity - left.similarity)
      .slice(0, MAX_SOURCES)
      .map(source => ({ ...source, similarity: Number(source.similarity.toFixed(4)) }));
  }

  async answerQuestion(userId, documentId, question, history = []) {
    const document = await this.database.query(
      `SELECT id, filename, status, processing_error AS "processingError"
       FROM documents
       WHERE id = $1 AND user_id = $2`,
      [documentId, userId]
    );
    if (document.rowCount === 0) {
      throw new DocumentServiceError(404, 'Document not found.');
    }

    const docRow = document.rows[0];
    if (docRow.status === 'processing') {
      throw new DocumentServiceError(409, 'Document is still being processed. Please try again shortly.');
    }
    if (docRow.status === 'failed') {
      throw new DocumentServiceError(
        422,
        docRow.processingError || 'Document processing failed. Please delete and re-upload this PDF.'
      );
    }

    const cacheKey = `${userId}:${documentId}`;
    let chunkRows = this.documentChunksCache.get(cacheKey);
    if (!chunkRows) {
      const storedChunks = await this.database.query(
        `SELECT c.chunk_index AS "chunkIndex", c.page_number AS "pageNumber",
                c.content, c.embedding
         FROM document_chunks c
         JOIN documents d ON d.id = c.document_id
         WHERE c.document_id = $1 AND d.user_id = $2
         ORDER BY c.chunk_index`,
        [documentId, userId]
      );
      if (storedChunks.rowCount === 0) {
        throw new Error('The document has no indexed text chunks.');
      }
      chunkRows = storedChunks.rows;
      this.setCachedDocumentChunks(cacheKey, chunkRows);
    }

    let sources = await this.selectRelevantChunks(docRow.filename, chunkRows, question);

    // Support follow-up questions about the same document (e.g. "Explain that simply", "Give an example")
    if (sources.length === 0 && Array.isArray(history) && history.length > 0) {
      const priorUserTurn = [...history].reverse().find(
        item => (item?.role === 'user' || item?.sender === 'user')
          && typeof (item?.content ?? item?.text) === 'string'
      );
      const priorText = priorUserTurn?.content ?? priorUserTurn?.text;
      if (priorText && priorText.trim() !== question.trim()) {
        sources = await this.selectRelevantChunks(docRow.filename, chunkRows, priorText);
      }
    }

    if (sources.length === 0) {
      return {
        answered: false,
        answer: 'This document does not contain enough information to answer that question.',
        sources: []
      };
    }

    if (this.generator) {
      try {
        const prompt = buildDocumentRagPrompt({
          filename: docRow.filename,
          question,
          retrievedChunks: sources,
          history
        });
        const generated = await this.generator.generateText(prompt);
        const parsed = parseDocumentRagResponse(generated.text);
        if (!parsed.answered) {
          return {
            answered: false,
            answer: parsed.answer,
            sources: [],
            model: generated.model
          };
        }
        return {
          answered: true,
          answer: parsed.answer,
          sources,
          model: generated.model
        };
      } catch (error) {
        console.error('Gemini PDF generation failed, returning retrieved passages:', error?.message || error);
      }
    }

    return {
      answered: true,
      answer: sources.map(source => source.excerpt).join('\n\n'),
      sources,
      fallback: true
    };
  }

  async deleteDocument(userId, documentId) {
    if (this.activeDocumentIds.has(documentId)) {
      this.cancelledDocumentIds.add(documentId);
    }
    this.documentChunksCache.delete(`${userId}:${documentId}`);
    const result = await this.database.query(
      'DELETE FROM documents WHERE id = $1 AND user_id = $2 RETURNING id',
      [documentId, userId]
    );
    if (result.rowCount === 0) {
      throw new DocumentServiceError(404, 'Document not found.');
    }
  }
}

export const documentService = new DocumentService();
