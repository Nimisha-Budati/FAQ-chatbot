# FAQ Chatbot

A full-stack AI FAQ chatbot that answers questions with semantic matching. The application includes separate user and administrator experiences, PostgreSQL persistence, voice input, conversation tools, feedback monitoring, FAQ training, personal insights, and a protected global Admin Console.

## Feature Overview

### Authentication and Roles

- User registration and login
- Separate User Login and Admin Login modes
- JWT-based sessions
- Password hashing with bcryptjs
- `user` and `admin` roles stored in PostgreSQL
- Admin account provisioned from environment variables
- Admin-only API routes and global data access
- Deleted users cannot continue using old sessions

### User Chat Experience

- Create multiple conversations
- Select conversations from the sidebar
- Rename conversations
- Pin and unpin conversations
- Search conversations by title or message text
- Delete individual conversations
- Clear the active conversation
- Clear all local conversations from Settings
- Automatic conversation titles
- User-specific local conversation history
- Quick questions shown in a new chat
- Auto-growing message input
- Typing indicator
- Responsive desktop, tablet, and mobile layout
- Mobile sidebar drawer with visible access control
- User name shown in the responsive header

### Chat Commands

Type `/` in the message box to access these commands:

- `/clear` clears the active conversation
- `/summarize` creates a local conversation summary
- `/help` displays application capabilities

### Voice and Export Tools

- Browser Speech Recognition microphone input
- Duplicate microphone transcript protection
- Export the active conversation as a text file
- Export local chat data as JSON from Settings
- Professional Lucide icons throughout the interface

### Semantic FAQ Engine

- TensorFlow.js Universal Sentence Encoder
- Sentence embeddings cached in memory
- Cosine similarity matching
- Natural-language question matching
- Fixed responses for greetings and common general conversation
- Support for repeated-letter greetings such as `hi`, `hii`, and `heyy`
- Fixed responses for farewells, thanks, help, identity, capabilities, and small talk
- Configurable similarity threshold
- Default threshold of above 70 percent
- Questions at or below the threshold are marked unanswered
- FAQ answer, confidence score, match status, and category returned to the client

### Feedback

- Helpful and Not Helpful response buttons
- One feedback record per user and answer
- Changing feedback updates the existing record
- Duplicate feedback records are prevented by a PostgreSQL unique index
- Feedback is visible to administrators in the Admin Console

### Personal Insights

Regular users can open **My Insights** to view their own browser chat activity:

- Total questions
- Active conversation threads
- Average answer confidence
- Intent and category distribution
- Match score health
- Time filters for all time, today, seven days, and thirty days

### Admin Console

Only administrators can open **Admin Console**. It provides global application management:

- Total registered users
- Total chat questions from all users
- Global average confidence
- Total FAQs
- Total feedback records
- Total unanswered questions
- Satisfaction rate
- All feedback records
- All unanswered questions
- User directory with roles and registration dates
- Per-user question, feedback, and unanswered counts
- Per-user last active time
- FAQ creation
- FAQ editing
- FAQ deletion
- FAQ search
- Custom FAQ categories
- FAQ training from unanswered questions
- Automatic embedding reload after FAQ changes
- Downloadable JSON system report
- FAQ Engine view
- Intelligence and analytics view

### Settings and Themes

- Light theme
- Dark theme
- Professional responsive light-theme styling
- Persistent theme preference
- Similarity threshold control
- Active account information
- Local chat-history export
- Clear local chat-history controls
- Responsive settings modal

## Application Workflow

1. A user registers or logs in.
2. The user starts a conversation or selects a quick question.
3. Greetings and common general messages receive fixed responses.
4. Other questions are embedded by Universal Sentence Encoder.
5. The embedding is compared with stored FAQ embeddings using cosine similarity.
6. If the score is above the configured threshold, the best FAQ answer is returned.
7. If the score is at or below the threshold, the question is saved in PostgreSQL as unanswered.
8. Every authenticated chat question and response is saved for global admin analytics.
9. Feedback is stored once per user and answer, then updated if the user changes it.
10. An administrator can train unanswered questions into new FAQs.
11. FAQ embeddings are rebuilt after training.

## Data Storage

PostgreSQL is the source of truth for server-side application data.

### PostgreSQL Tables

- `users`: accounts, roles, credentials, and registration dates
- `faqs`: questions, answers, categories, and owners
- `chat_questions`: all authenticated chat questions, answers, confidence scores, match status, categories, and users
- `feedback`: one feedback record per user and answer
- `unanswered_questions`: low-confidence questions awaiting administrator training

Browser LocalStorage stores only client-side data:

- Conversation history
- Active conversation ID
- Theme preference
- Similarity threshold preference
- Current authentication token and user profile

The old local JSON data files are not required. PostgreSQL is the active database.

## Technology Stack

### Frontend

- React 18
- Vite
- Lucide React
- CSS
- Browser LocalStorage
- Web Speech API

### Backend

- Node.js
- Express
- PostgreSQL
- `pg`
- JSON Web Tokens
- `bcryptjs`
- CORS
- dotenv

### Machine Learning

- TensorFlow.js
- Universal Sentence Encoder
- Vector embeddings
- Cosine similarity

## Project Structure

```text
faq-chatbot/
├── backend/
│   ├── controllers/
│   │   └── authController.js
│   ├── middleware/
│   │   └── authMiddleware.js
│   ├── routes/
│   │   ├── admin.js
│   │   └── chat.js
│   ├── services/
│   │   └── faqService.js
│   ├── db.js
│   ├── server.js
│   ├── package.json
│   └── .env
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── hooks/
│   │   ├── services/
│   │   ├── App.jsx
│   │   ├── App.css
│   │   └── main.jsx
│   ├── index.html
│   ├── package.json
│   └── vite.config.js
├── screenshots/
├── .gitignore
└── README.md
```

## Requirements

- Node.js 18 or newer
- PostgreSQL 14 or newer
- npm

## Database Setup

Create a PostgreSQL database named `faq-chatbot`:

```sql
CREATE DATABASE "faq-chatbot";
```

## Environment Configuration

Create `backend/.env`:

```env
DATABASE_URL=postgresql://postgres:YOUR_PASSWORD@localhost:5432/faq-chatbot
JWT_SECRET=replace-with-a-long-random-secret
ADMIN_NAME=Administrator
ADMIN_EMAIL=admin@example.com
ADMIN_PASSWORD=replace-with-a-strong-admin-password
```

The backend creates or updates the administrator account during startup using `ADMIN_EMAIL` and `ADMIN_PASSWORD`.

Keep `backend/.env` private. Never commit it to Git.

## Installation

Install backend dependencies:

```bash
cd backend
npm install
```

Install frontend dependencies:

```bash
cd frontend
npm install
```

## Run the Application

Start the backend in one terminal:

```bash
cd backend
npm run dev
```

The backend API runs at:

```text
http://localhost:3000/api
```

Start the frontend in another terminal:

```bash
cd frontend
npm run dev -- --port 5173
```

Open the application at:

```text
http://localhost:5173
```

## Login Modes

### User Login

Use User Login to register and access personal chat, feedback, and My Insights.

### Admin Login

Use Admin Login with the credentials configured in `backend/.env`.

Administrators can access global analytics, the user directory, FAQ management, feedback, unanswered questions, training, and report export.

Regular users cannot access administrator routes.

## FAQ Training Workflow

1. Log in with User Login.
2. Ask a question that is not answered confidently.
3. The question is saved in the PostgreSQL `unanswered_questions` table.
4. Log in with Admin Login.
5. Open **Admin Console**.
6. Open **FAQ Engine**.
7. Select the unanswered question.
8. Enter the answer and category.
9. Select **Train and Clear Log**.
10. The FAQ is stored in PostgreSQL and the semantic embeddings reload.

## Useful Commands

Run the backend in development mode:

```bash
cd backend
npm run dev
```

Run the backend in production mode:

```bash
cd backend
npm start
```

Build the frontend:

```bash
cd frontend
npm run build
```

Preview the production frontend:

```bash
cd frontend
npm run preview
```

## Screenshot Naming Convention

Use lowercase names with hyphens for new screenshots:

```text
screenshots/
├── auth-login.png
├── auth-register.png
├── user-chat-light.png
├── user-chat-dark.png
├── user-insights-light.png
├── user-insights-dark.png
├── admin-console-light.png
├── admin-console-dark.png
├── admin-analytics-light.png
├── admin-analytics-dark.png
├── settings-light.png
└── settings-dark.png
```

Naming rules:

- Use lowercase letters.
- Separate words with hyphens.
- Start with `auth`, `user`, `admin`, or `settings`.
- Add `light` or `dark` for theme-specific screenshots.
- Use `.png` format.

Existing screenshots do not need to be renamed. Use the convention above for new screenshots.

## Security

- Never commit `backend/.env`.
- Use a long random `JWT_SECRET`.
- Use a strong PostgreSQL password.
- Keep administrator credentials private.
- Admin routes require the `admin` role.
- Stale sessions for deleted users are rejected.
- Do not commit passwords, tokens, or private credentials.

