import express from 'express';
import multer from 'multer';
import { chatLimiter, documentUploadLimiter } from '../middleware/rateLimitMiddleware.js';
import { DocumentServiceError, documentService } from '../services/documentService.js';

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const DOCUMENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 0, parts: 1 },
  fileFilter: (req, file, callback) => {
    const filename = file.originalname.replace(/\\/g, '/').split('/').pop();
    if (!filename?.toLowerCase().endsWith('.pdf')) {
      return callback(new DocumentServiceError(415, 'Only PDF files can be uploaded.'));
    }
    return callback(null, true);
  }
});

const parsePdfUpload = (req, res, next) => {
  upload.single('file')(req, res, error => {
    if (!error) return next();
    if (error instanceof multer.MulterError) {
      const tooLarge = error.code === 'LIMIT_FILE_SIZE';
      return res.status(tooLarge ? 413 : 400).json({
        error: tooLarge
          ? `PDF files must be ${MAX_UPLOAD_BYTES / (1024 * 1024)} MB or smaller.`
          : 'Upload exactly one PDF file.'
      });
    }
    if (error instanceof DocumentServiceError) {
      return res.status(error.status).json({ error: error.message });
    }
    return next(error);
  });
};

export const createDocumentsRouter = ({
  service = documentService,
  readLimiter = chatLimiter,
  uploadLimiter = documentUploadLimiter
} = {}) => {
  const router = express.Router();

  router.use((req, res, next) => {
    if (typeof req.user?.userId !== 'string' || !req.user.userId) {
      return res.status(401).json({ error: 'Authentication is required.' });
    }
    return next();
  });

  router.get('/', readLimiter, async (req, res) => {
    try {
      const search = typeof req.query.q === 'string' ? req.query.q : '';
      return res.json(await service.listDocuments(req.user.userId, search));
    } catch (error) {
      console.error('List documents error:', error);
      return res.status(500).json({ error: 'Could not load your documents.' });
    }
  });

  router.get('/:id', readLimiter, async (req, res) => {
    if (!DOCUMENT_ID_PATTERN.test(req.params.id)) {
      return res.status(400).json({ error: 'Invalid document ID.' });
    }
    try {
      return res.json(await service.getDocument(req.user.userId, req.params.id));
    } catch (error) {
      if (error instanceof DocumentServiceError) {
        return res.status(error.status).json({ error: error.message });
      }
      console.error('Get document status error:', error);
      return res.status(500).json({ error: 'Could not load this document.' });
    }
  });

  router.post('/', uploadLimiter, parsePdfUpload, async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Choose a PDF file to upload.' });
    try {
      const document = await service.uploadDocument(req.user.userId, req.file);
      return res.status(201).json(document);
    } catch (error) {
      if (error instanceof DocumentServiceError) {
        return res.status(error.status).json({ error: error.message });
      }
      console.error('Document upload error:', error);
      return res.status(500).json({ error: 'Could not process this PDF. Please try another file.' });
    }
  });

  router.post('/:id/ask', readLimiter, async (req, res) => {
    if (!DOCUMENT_ID_PATTERN.test(req.params.id)) {
      return res.status(400).json({ error: 'Invalid document ID.' });
    }
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question) return res.status(400).json({ error: 'Enter a question about this document.' });
    if (question.length > 2000) {
      return res.status(400).json({ error: 'Questions must be 2000 characters or fewer.' });
    }

    const rawHistory = Array.isArray(req.body?.history) ? req.body.history.slice(-6) : [];
    try {
      return res.json(await service.answerQuestion(req.user.userId, req.params.id, question, rawHistory));
    } catch (error) {
      if (error instanceof DocumentServiceError) {
        return res.status(error.status).json({ error: error.message });
      }
      console.error('Document question error:', error);
      return res.status(500).json({ error: 'Could not answer from this document.' });
    }
  });

  router.delete('/:id', readLimiter, async (req, res) => {
    if (!DOCUMENT_ID_PATTERN.test(req.params.id)) {
      return res.status(400).json({ error: 'Invalid document ID.' });
    }
    try {
      await service.deleteDocument(req.user.userId, req.params.id);
      return res.json({ success: true });
    } catch (error) {
      if (error instanceof DocumentServiceError) {
        return res.status(error.status).json({ error: error.message });
      }
      console.error('Document deletion error:', error);
      return res.status(500).json({ error: 'Could not delete this document.' });
    }
  });

  return router;
};

export default createDocumentsRouter();
