import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { fileURLToPath } from 'url';
import path from 'path';
import chatRouter from './routes/chat.js';
import adminRouter from './routes/admin.js';
import savedAnswersRouter from './routes/savedAnswers.js';
import documentsRouter from './routes/documents.js';
import { faqService } from './services/faqService.js';
import { documentService } from './services/documentService.js';
import { geminiService } from './services/geminiService.js';
import { registerUser, loginUser, logoutUser } from './controllers/authController.js';
import { verifyToken } from './middleware/authMiddleware.js';
import { initializeDatabase } from './db.js';
import { corsOriginCallback, validateStartupConfiguration } from './config/securityConfig.js';
import { loginLimiter, registrationLimiter } from './middleware/rateLimitMiddleware.js';
dotenv.config();

export const createApp = () => {
  const app = express();
  if (process.env.TRUST_PROXY === 'true') app.set('trust proxy', 1);
  app.use(cors({ origin: corsOriginCallback, credentials: false }));
  app.use(express.json({ limit: '1mb' }));
  app.post('/api/auth/register', registrationLimiter, registerUser);
  app.post('/api/auth/login', loginLimiter, loginUser);
  app.post('/api/auth/logout', verifyToken, logoutUser);
  app.use('/api/chat', verifyToken, chatRouter);
  app.use('/api/saved-answers', verifyToken, savedAnswersRouter);
  app.use('/api/documents', verifyToken, documentsRouter);
  app.use('/api/admin', verifyToken, adminRouter);
  app.use((err, req, res, next) => {
    if (err?.message === 'Origin is not allowed by CORS policy.') {
      return res.status(403).json({ error: 'Origin is not allowed.' });
    }
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Request body is too large.' });
    }
    console.error('Unhandled Server Error:', err);
    return res.status(500).json({ error: 'Internal Server Error' });
  });
  return app;
};

const isDirectRun = process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  try {
    validateStartupConfiguration();
  } catch (error) {
    console.error(`Startup configuration error: ${error.message}`);
    process.exit(1);
  }

  const app = createApp();
  const PORT = process.env.PORT || 3000;
  console.log('Initializing AI Semantic Matching System with Gemini Embeddings & Flash RAG...');
  initializeDatabase()
    .then(() => faqService.initialize())
    .then(() => documentService.migrateLegacyEmbeddings())
    .then(() => geminiService.verifyGenerativeModel().catch(err => {
      console.warn(`⚠️ Gemini generative model verification warning: ${err.message}`);
    }))
    .then(() => {
      app.listen(PORT, () => {
        console.log(`=================================================`);
        console.log(`🚀 Secure Multi-User Server running smoothly on port ${PORT}`);
        console.log(`🤖 Gemini Embeddings & Flash RAG ready (${geminiService.getActiveModel()})`);
        console.log(`=================================================`);
      });
    })
    .catch((err) => {
      console.error('CRITICAL: Failed to initialize database or Gemini embeddings. Server aborting.', err.message);
      process.exit(1);
    });
}