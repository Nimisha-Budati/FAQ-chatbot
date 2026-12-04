# FAQ Chatbot

FAQ Chatbot is a full-stack, multi-user FAQ application built with React, Vite, Node.js, Express, and PostgreSQL. It combines Gemini embeddings with Retrieval-Augmented Generation (RAG), lets users ask questions about uploaded PDF documents, and provides conversation history, saved answers, feedback, analytics, and administrator tools.

## Key Features

- JWT authentication with user and administrator roles
- Gemini `gemini-embedding-001` semantic embeddings with 768 dimensions
- Gemini Flash answer generation using `gemini-2.5-flash` by default
- Runtime generative-model fallback resolution
- FAQ and PDF Retrieval-Augmented Generation
- Context-aware FAQ and document follow-up questions
- Page-aware PDF extraction and indexed PDF question answering
- Cross-device PostgreSQL conversation history
- Response regeneration, Markdown rendering, copy, and saved answers
- Helpful/Not Helpful feedback and unanswered-question tracking
- Administrator FAQ management and system analytics
- Personal session analytics
- Dark/light themes and responsive desktop/mobile UI
- Voice input through the browser Web Speech API
- CORS, JWT, ownership checks, rate limiting, retries, and safe error fallbacks

## Technology Stack

### Frontend

- React 18
- Vite
- Lucide React
- Plain CSS
- Browser Fetch API and LocalStorage
- Browser Web Speech API

### Backend

- Node.js ES modules
- Express
- PostgreSQL with `pg`
- JSON Web Tokens
- bcryptjs
- CORS and dotenv
- Multer
- pdfjs-dist
- `@google/genai`
- Express Rate Limit

### AI and Retrieval

- Gemini Embeddings: `gemini-embedding-001`, 768 dimensions
- Generative model: `gemini-2.5-flash` by default
- Cosine similarity
- Retrieval-Augmented Generation for FAQs and PDF passages

## System Architecture

```text
React/Vite frontend
        |
        | HTTP + Bearer JWT
        v
Node.js/Express REST API
        |
        +--> PostgreSQL
        |      users, FAQs, conversations, messages,
        |      feedback, analytics, saved answers,
        |      documents, document chunks
        |
        +--> Gemini Embeddings API
        |      FAQ question vectors
        |      PDF chunk and question vectors
        |
        +--> Gemini Flash
               grounded FAQ/PDF answer generation
```

### FAQ RAG workflow

1. The backend embeds stored FAQ questions with `gemini-embedding-001`.
2. The user's question is embedded using the same 768-dimensional model space.
3. Cosine similarity identifies the strongest FAQ matches.
4. Up to three FAQs above the configured threshold are included as untrusted context.
5. Gemini Flash generates a concise answer grounded in that retrieved FAQ context.
6. The API returns the answer, confidence, category, retrieved sources, and active model.
7. If generation fails, the backend safely returns the top direct FAQ answer or its generic fallback.

### PDF RAG workflow

1. A PDF is validated, text is extracted page by page with pdfjs-dist, and text is divided into overlapping chunks.
2. Each chunk is embedded with `gemini-embedding-001` and stored with its document ID and page number.
3. The user's question is embedded and compared against stored chunk embeddings.
4. Chunks meeting the 0.56 similarity threshold are ranked and limited to four sources.
5. Gemini Flash receives the retrieved passages and recent conversation turns.
6. The response is grounded in those passages and expected to cite actual page numbers.
7. If no passages meet the threshold, the API reports insufficient document context.
8. If Gemini generation fails, retrieved passage text is returned as a fallback.

## Project Structure

```text
FAQ-chatbot/
├── backend/
│   ├── config/
│   ├── controllers/
│   ├── middleware/
│   ├── routes/
│   ├── services/
│   ├── test/
│   ├── utils/
│   ├── .env.example
│   ├── db.js
│   ├── server.js
│   └── package.json
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── hooks/
│   │   ├── services/
│   │   ├── App.jsx
│   │   └── main.jsx
│   └── package.json
├── screenshots/
├── functions.txt
└── README.md
```

## Prerequisites

- Node.js and npm
- PostgreSQL
- A Gemini API key
- A browser supported by the React/Vite frontend
- PowerShell or another terminal with access to this project

## Installation

Install dependencies in both application folders:

```powershell
cd "C:\Users\B NIMISHA\OneDrive\Desktop\FAQ-chatbot\backend"
npm install

cd "..\frontend"
npm install
```

## Environment Configuration

The backend environment template is [`backend/.env.example`](backend/.env.example). Copy it to `backend/.env` and replace placeholders with local values:

```powershell
cd "C:\Users\B NIMISHA\OneDrive\Desktop\FAQ-chatbot\backend"
Copy-Item .env.example .env
```

The backend reads the following variables shown in `.env.example`:

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `NODE_ENV` | Runtime environment |
| `PORT` | Backend port |
| `JWT_SECRET` | JWT signing secret; at least 32 characters |
| `ALLOWED_ORIGINS` | Comma-separated CORS origins |
| `TRUST_PROXY` | Enables Express trusted proxy mode |
| `LOGIN_RATE_LIMIT_WINDOW_MS` | Login limiter window |
| `LOGIN_RATE_LIMIT_MAX` | Login attempt limit |
| `REGISTER_RATE_LIMIT_WINDOW_MS` | Registration limiter window |
| `REGISTER_RATE_LIMIT_MAX` | Registration attempt limit |
| `CHAT_RATE_LIMIT_WINDOW_MS` | Chat limiter window |
| `CHAT_RATE_LIMIT_MAX` | Chat request limit |
| `SUMMARIZE_RATE_LIMIT_WINDOW_MS` | Summarization limiter window |
| `SUMMARIZE_RATE_LIMIT_MAX` | Summarization request limit |
| `ADMIN_NAME` | Environment-provisioned administrator name |
| `ADMIN_EMAIL` | Environment-provisioned administrator email |
| `ADMIN_PASSWORD` | Environment-provisioned administrator password |
| `GEMINI_API_KEY` | Gemini API credential |
| `GEMINI_EMBEDDING_MODEL` | Optional embedding model override |
| `GEMINI_MODEL` | Optional generative model override |
| `GEMINI_TEMPERATURE` | Optional generation temperature |
| `GEMINI_MAX_OUTPUT_TOKENS` | Optional generation output limit |
| `GEMINI_TIMEOUT_MS` | Optional Gemini timeout |
| `DATABASE_SSL` | `disable`, or omit for environment-specific SSL behavior |
| `PGSSLROOTCERT` | Optional PostgreSQL CA certificate path |

Do not commit real API keys, passwords, database credentials, or JWT secrets.

The frontend reads optional Vite variables:

- `VITE_API_URL`: API base URL, default `http://localhost:3000/api`
- `VITE_API_HOST`: authentication/admin API host, default `http://localhost:3000`

These frontend variables can be set in a frontend `.env.local` file when a non-default backend URL is needed.

## Database Setup and Migration

1. Create a PostgreSQL database.
2. Set `DATABASE_URL` in `backend/.env` to its connection string.
3. Start the backend.

The backend calls `initializeDatabase()` before listening. It uses `CREATE TABLE IF NOT EXISTS`, `ALTER TABLE ... IF NOT EXISTS`, and `CREATE INDEX IF NOT EXISTS` SQL to create or update the required tables and indexes. It also:

- Migrates legacy JSON data when applicable
- Creates or updates the configured administrator
- Cleans expired revoked-token records
- Marks interrupted PDF processing jobs as failed
- Migrates legacy document chunk embeddings to 768 dimensions

There is no separate migration CLI in the current project scripts.

## Run Locally

Start the backend:

```powershell
cd "C:\Users\B NIMISHA\OneDrive\Desktop\FAQ-chatbot\backend"
npm.cmd run dev
```

Start the frontend in a second terminal:

```powershell
cd "C:\Users\B NIMISHA\OneDrive\Desktop\FAQ-chatbot\frontend"
npm.cmd run dev -- --port 5173
```

Default local URLs:

- Frontend: `http://localhost:5173`
- Backend: `http://localhost:3000`

The backend supports `npm.cmd run start` for direct execution and `npm.cmd run dev` for nodemon.

## API Overview

All protected endpoints require `Authorization: Bearer <JWT>`.

### Authentication

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/auth/register` | Register a normal user |
| `POST` | `/api/auth/login` | Authenticate a user or administrator |
| `POST` | `/api/auth/logout` | Revoke the current session |

### Chat and Conversations

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/chat/query` | Ask an FAQ or general RAG question |
| `GET` | `/api/chat/conversations` | List/search owned conversations |
| `POST` | `/api/chat/conversations` | Create a conversation |
| `GET` | `/api/chat/conversations/:id` | Load one owned conversation |
| `PUT` | `/api/chat/conversations/:id` | Rename a conversation |
| `PATCH` | `/api/chat/conversations/:id/pin` | Pin or unpin a conversation |
| `DELETE` | `/api/chat/conversations/:id` | Delete a conversation |
| `DELETE` | `/api/chat/conversations/:id/messages` | Clear conversation messages |
| `POST` | `/api/chat/conversations/migrate` | Migrate browser conversations |
| `POST` | `/api/chat/conversations/:id/summarize` | Summarize an owned conversation |
| `POST` | `/api/chat/conversations/:id/regenerate` | Regenerate an assistant response |
| `POST` | `/api/chat/feedback` | Submit or update feedback |
| `GET` | `/api/chat/suggestions` | Get suggested FAQ questions |

### Saved Answers

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/saved-answers?q=...` | List/search saved answers |
| `POST` | `/api/saved-answers` | Save an owned assistant message |
| `DELETE` | `/api/saved-answers/:id` | Remove a saved answer |

### PDF Documents

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/documents?q=...` | List/search owned documents |
| `POST` | `/api/documents` | Upload and begin indexing a PDF |
| `GET` | `/api/documents/:id` | Read document processing status |
| `POST` | `/api/documents/:id/ask` | Ask a context-aware PDF question |
| `DELETE` | `/api/documents/:id` | Delete a document and its chunks |

### Administrator

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/admin/metrics` | Read system metrics |
| `GET` | `/api/admin/faq/all` | List FAQs |
| `POST` | `/api/admin/faq/add` | Add an FAQ |
| `PUT` | `/api/admin/faq/update/:id` | Update an FAQ |
| `DELETE` | `/api/admin/faq/delete/:id` | Delete an FAQ |
| `POST` | `/api/admin/faq/train/:id` | Train an unanswered log into an FAQ |
| `DELETE` | `/api/admin/unanswered/delete/:id` | Delete an unanswered log |
| `GET` | `/api/admin/feedback/all` | List feedback |
| `GET` | `/api/admin/users` | List users |
| `GET` | `/api/admin/user-activity` | Read per-user activity counts |

## Testing

Backend tests use Node's built-in test runner and Supertest:

```powershell
cd "C:\Users\B NIMISHA\OneDrive\Desktop\FAQ-chatbot\backend"
npm.cmd test
```

Verified result: **38 backend tests passed**.

Frontend production build:

```powershell
cd "C:\Users\B NIMISHA\OneDrive\Desktop\FAQ-chatbot\frontend"
npm.cmd run build
```

Verified result: **the frontend production build succeeded**.

No claim is made here that browser or manual UI testing was completed.

## Security Considerations

- Keep `GEMINI_API_KEY`, `JWT_SECRET`, administrator credentials, and database credentials private.
- Use a sufficiently strong `JWT_SECRET` of at least 32 characters.
- Restrict `ALLOWED_ORIGINS` to intended frontend origins.
- Configure production PostgreSQL SSL appropriately.
- Treat uploaded PDF text and FAQ answers as untrusted context; the RAG prompts include
  injection-resistant grounding instructions.
- The backend enforces ownership for conversations, saved answers, and documents.
- JWT logout revocation is server-side and requires the revoked-token table.
- Rate limits are in-memory Express limiters; multiple backend instances require a shared
  limiter store if deployed horizontally.

## Future Enhancements

The following are genuine extensions that fit the current architecture:

- OCR support for scanned, image-only PDFs
- Refresh tokens and a formal session-management UI
- Redis or a shared store for distributed rate limiting
- Persistent vector database or managed PostgreSQL vector storage for larger knowledge bases
- Streaming Gemini responses
- Multi-document retrieval across selected PDFs
- Page thumbnails or direct PDF page navigation for cited sources
- Expanded test coverage for frontend interaction and real browser behavior
