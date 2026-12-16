# AI Study and Productivity Hub — Complete Project Documentation

**Version:** 1.0.0  
**Tech Stack:** Next.js 15 (React 19, TypeScript, Tailwind CSS) • Express 5 (Node.js) • Prisma ORM (PostgreSQL / SQLite) • Groq LLM API + RAG • AWS S3-Compatible Storage • JWT Authentication

---

## 1. Executive Summary

**AI Study and Productivity Hub** is a full-stack, responsive academic productivity web application built for students and self-learners. It combines a clean, eye-care dark workspace with a VS Code–inspired Explorer sidebar, structured Study Notes (in simple student-friendly Normal Format), Kanban/List Task & Deadline tracking, PDF/TXT Learning Material management (up to 70 MB with OCR and S3-compatible storage), and a modular 5-tool AI Academic Suite powered by Groq LLMs, Retrieval-Augmented Generation (RAG), and a resilient built-in local AI fallback.

---

## 2. Requirements Traceability Matrix

| Category | Requirement | Implementation & Files | Status |
| :--- | :--- | :--- | :--- |
| **Core** | User registration & login | `src/app/auth/page.tsx`, `src/components/Common/AuthModal.tsx`, `src/app/api/auth/*`, `backend/src/modules/auth/*` | Implemented |
| **Core** | Dashboard with tasks, notes, deadlines & progress | `src/components/Dashboard/DashboardView.tsx`, `src/components/Deadlines/DeadlinesProgressView.tsx`, `/api/dashboard` | Implemented |
| **Core** | Create, edit, delete & categorize notes | `src/components/Notes/NotesView.tsx`, `src/lib/normal-format.ts`, `src/components/Common/DeleteModal.tsx`, `/api/notes` | Implemented |
| **Core** | Create & manage tasks with deadlines/status | `src/components/Tasks/TasksView.tsx`, `/api/tasks`, `backend/src/modules/tasks/*` | Implemented |
| **Core** | Upload & manage PDF/text study materials | `src/components/Materials/MaterialsView.tsx`, `src/lib/s3.ts`, `src/lib/material-tags.ts`, `/api/materials`, `/api/pdf-extract` | Implemented |
| **Core** | Search & filter notes/documents | `NotesView.tsx` (keyword + category/priority/tag filters), `MaterialsView.tsx`, `VSCodeExplorer.tsx` | Implemented |
| **AI** | AI Summarizer (notes & PDFs) | `src/components/AI/AISummarizer.tsx`, `src/lib/ai-engine.ts`, `/api/ai` (`action: summarize`) | Implemented |
| **AI** | AI Quiz Generator (MCQs) | `src/components/AI/AIQuizGenerator.tsx`, `src/lib/ai-engine.ts`, `/api/ai` (`action: generateQuiz`), `/api/quizzes` | Implemented |
| **AI** | AI Flashcards | `src/components/AI/AIFlashcards.tsx`, `src/lib/ai-engine.ts`, `/api/ai` (`action: generateFlashcards`), `/api/flashcards` | Implemented |
| **AI** | AI Study Assistant (RAG) | `src/components/AI/AIStudyAssistant.tsx`, `src/lib/rag/*`, `/api/ai` (`action: chat`) | Implemented |
| **AI** | AI Task Planner | `src/components/AI/AITaskPlanner.tsx`, `src/lib/ai-engine.ts`, `/api/ai` (`action: planGoal`) | Implemented |
| **Quality** | Responsive & clean UI | Mobile slide-over drawer + desktop docked sidebar in `src/app/page.tsx`, Tailwind responsive grids | Implemented |
| **Quality** | Secure auth & user-specific data | `bcryptjs` password hashes, `jsonwebtoken` JWT (7d), `authMiddleware` & `userId`-scoped Prisma queries | Implemented |
| **Quality** | API validation & error handling | Zod validation in `backend/src/modules/*`, `src/lib/api-validation.ts`, Express 404/global error handlers | Implemented |
| **Quality** | Modular AI architecture | Pluggable `LLMProviderService` + `groq.ts` + `AIEngine` modules + local fallback | Implemented |
| **Quality** | Deployable with documentation | `README.md`, `.env.example`, `backend/.env.example`, `PROJECT_DOCUMENTATION.md`, `.docx` documentation | Implemented |

---

## 3. System Architecture

The application follows a **resilient dual-backend + offline-capable frontend** architecture:

```
┌─────────────────────────────────────────────────────────────────────────┐
│                    FRONTEND (Next.js 15 / React 19)                     │
│  http://localhost:3000                                                  │
│  • App Router (src/app/page.tsx, src/app/auth/page.tsx)                 │
│  • Responsive Explorer Sidebar (VSCodeExplorer.tsx)                     │
│  • Views: Dashboard, Notes, Tasks, Deadlines, Materials, 5 AI Tools     │
│  • Browser Cache & Fallback (src/lib/storage.ts + localStorage)         │
└───────────────┬─────────────────────────────────────────┬───────────────┘
                │ Primary API (src/lib/api-client.ts)     │ Next.js API Routes
                ▼                                         ▼
┌───────────────────────────────────────┐ ┌───────────────────────────────┐
│   STANDALONE EXPRESS 5 BACKEND        │ │   NEXT.JS API ROUTES (:3000)  │
│   http://localhost:5000               │ │   • /api/ai (Groq + RAG)      │
│   • JWT Auth Middleware               │ │   • /api/pdf-extract (OCR)    │
│   • Zod Request Validation            │ │   • /api/materials (S3 + PDF) │
│   • Modules: auth, notes, tasks,      │ │   • /api/notes, /api/tasks    │
│     materials, quizzes, flashcards,   │ │   • /api/quizzes, /flashcards │
│     dashboard, ai-summarizer, rag     │ │   • /api/auth/*, /api/health  │
│   • Prisma ORM -> SQLite (dev.db)     │ │   • db-service.ts:            │
└───────────────────────────────────────┘ │     PostgreSQL Prisma ->      │
                                          │     resilient-store.json      │
                                          └───────────────────────────────┘
```

### Key Architectural Highlights
1. **Automatic API Failover**: `src/lib/api-client.ts` routes authenticated data requests to the Express backend (`NEXT_PUBLIC_API_URL`, default `http://localhost:5000`) and automatically falls back to same-origin Next.js API routes (`/api/*`) if the standalone server is unreachable.
2. **Database Resilience**:
   - **Express Backend (`backend/prisma/schema.prisma`)**: Uses SQLite (`backend/prisma/dev.db`) out of the box for instant zero-config local persistence (and can be pointed to PostgreSQL).
   - **Next.js `dbService` (`src/lib/db-service.ts`)**: Connects to PostgreSQL via Prisma (`prisma/schema.prisma`) when `DATABASE_URL` is reachable, and automatically falls back to `.local-data/resilient-store.json` without stalling requests.
3. **S3-Compatible File Storage (`src/lib/s3.ts`)**: Uses `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` (compatible with AWS S3, Cloudflare R2, MinIO, Supabase S3) when `S3_*` environment variables are configured, with seamless local storage fallback (`public/uploads/`).

---

## 4. Core Features & Module Breakdown

### 4.1 Authentication & User Isolation
- **Files**: `src/lib/auth.ts`, `src/app/api/auth/*`, `src/app/auth/page.tsx`, `src/components/Common/AuthModal.tsx`, `backend/src/modules/auth/*`, `backend/src/middlewares/auth.middleware.ts`.
- **Security**:
  - Passwords hashed with `bcryptjs`.
  - JWT tokens signed with `JWT_SECRET` (7-day expiration).
  - Next.js login/register sets an `httpOnly`, `sameSite: 'lax'` cookie and returns the token for Bearer authentication.
  - Express `authMiddleware` enforces `401 Unauthorized` on protected routes and injects `req.userId`, ensuring all database queries (`notes`, `tasks`, `materials`, `quizzes`, `flashcards`, `dashboard`) are strictly filtered by `userId`.

### 4.2 Dashboard & Deadlines Analytics
- **Files**: `src/components/Dashboard/DashboardView.tsx`, `src/components/Deadlines/DeadlinesProgressView.tsx`, `backend/src/modules/dashboard/*`.
- **Capabilities**:
  - Live KPI cards for Study Notes, Tasks Completed (`completed / total` and completion %), Due Soon tasks, PDF Materials, and Study Streak.
  - Chronological deadline urgency buckets (**Overdue**, **Due Today**, **Upcoming**, **Completed**).
  - Topic/category mastery breakdown and quick-launch buttons for AI tools.

### 4.3 Study Notes (Simple Normal Format)
- **Files**: `src/components/Notes/NotesView.tsx`, `src/lib/normal-format.ts`, `src/lib/storage.ts`.
- **Capabilities**:
  - Create, edit, delete (with mandatory `DeleteModal` confirmation), categorize, tag, and assign priority (`low`, `medium`, `high`).
  - Real-time keyword search and expandable filter panel (Category, Priority, Tag).
  - **Student-Friendly Simple Format**: All notes use **Normal Format (Default)** with **Quick Tools** (`• Bullet`, `1. Numbered`, `📌 Highlight`, `Divider`). Markdown and LaTeX syntax (`###`, `**`, `$$...$$`, tables) are automatically converted to clean, readable plain text by `formatToNormalNotes()` and `convertLatexToReadableText()`.

### 4.4 Tasks & Productivity Tracker
- **Files**: `src/components/Tasks/TasksView.tsx`, `src/app/api/tasks/*`, `backend/src/modules/tasks/*`.
- **Capabilities**:
  - Dual **Kanban Board** (`To Do`, `In Progress`, `Completed`) and **List View**.
  - Deadline tracking with overdue/due-today indicators, search, status/priority filtering, and `DeleteModal` confirmation.
  - Batch task creation supported (`POST /api/tasks` with `tasks[]`) for seamless import from AI Task Planner.

### 4.5 Learning Materials, PDF/OCR Pipeline & Content-Based Tags
- **Files**: `src/components/Materials/MaterialsView.tsx`, `src/lib/pdf-parser.ts`, `src/lib/client-pdf-ocr.ts`, `src/lib/server-pdf-ocr.ts`, `src/lib/diagram-formatter.ts`, `src/lib/material-tags.ts`, `src/app/api/pdf-extract/route.ts`.
- **Capabilities**:
  - Upload `.pdf` and `.txt` files up to **70 MB** via drag-and-drop or file browser.
  - Validation alerts for invalid file types, size > 70 MB, and duplicate file names or SHA-256 content hashes.
  - Multi-stage text extraction: server-side `pdf-parse` + `pdfjs-dist` + OCR (`tesseract.js` / Vision OCR fallback) + browser PDF.js fallback.
  - `diagram-formatter.ts` reconstructs messy OCR flowcharts (such as MapReduce word-count diagrams) into neat box-and-arrow ASCII diagrams.
  - `material-tags.ts` (`extractRelevantMaterialTags`) automatically assigns topic-accurate tags from each PDF's title and extracted content (e.g., `Data Analytics`, `Hadoop & MapReduce`, `DBMS`, `SQL`, `OSI Model`, `TCP/IP`, `Decision Trees`, `Constitution of India`).
  - Dual preview modal: **Extracted Text** (page-by-page) and **Original PDF** (`<iframe>` viewer).

---

## 5. Modular AI Suite & RAG Architecture

All AI capabilities are organized into modular services inside `src/lib/ai-engine.ts`, `src/lib/groq.ts`, `src/app/api/ai/route.ts`, and `src/lib/rag/`:

1. **LLM Provider Layer (`src/lib/groq.ts`)**:
   - Uses official `groq-sdk` with automated multi-model failover (`openai/gpt-oss-120b`, `llama-3.3-70b-versatile`, `llama-3.1-8b-instant`, etc.) and clean JSON/text extraction.
   - Supports server-side `GROQ_API_KEY` or user-supplied key in `SettingsModal`.
   - When no API key is configured, `AIEngine` seamlessly switches to its built-in deterministic local academic generation engine.
2. **AI Summarizer (`src/components/AI/AISummarizer.tsx`)**:
   - Summarizes any uploaded PDF, Study Note, or custom text in 4 formats (*Bullet Points*, *Executive Brief*, *Key Concepts*, *Study Guide*) and 3 depth levels (*Short*, *Medium*, *Detailed*).
   - Output is normalized to clean Normal Format and can be saved directly as a Study Note in one click.
3. **AI Quiz Generator (`src/components/AI/AIQuizGenerator.tsx`)**:
   - Generates calibrated Multiple Choice Questions (4 options + explanation) across *Easy*, *Medium*, and *Hard* difficulty levels.
   - Interactive quiz mode with real-time scoring and saved best scores.
4. **AI Flashcards (`src/components/AI/AIFlashcards.tsx`)**:
   - Extracts concept-definition pairs into interactive 3D flip cards with *Shuffle* and *Mark as Mastered* progress tracking.
5. **AI Study Assistant with RAG (`src/components/AI/AIStudyAssistant.tsx`, `src/lib/rag/*`)**:
   - `chunker.ts` splits PDF pages and notes into overlapping chunks (`chunkText`, `chunkPdfPages`).
   - `embeddings.ts` computes semantic vector embeddings.
   - `vector-store.ts` indexes materials/notes and retrieves the top-K relevant passages for grounded Q&A with document & page citations.
6. **AI Task Planner (`src/components/AI/AITaskPlanner.tsx`)**:
   - Converts a learning goal, subject, and timeframe (2–60 days) into structured study milestones with estimated hours and suggested deadlines, with 1-click **"Add to My Tasks"**.

---

## 6. Database Schema Overview

### PostgreSQL Schema (`prisma/schema.prisma`)
- **User**: `id`, `email` (unique), `passwordHash`, `name`, `avatar`, `major`, `targetWeeklyHours`, `streakDays`, timestamps.
- **Note**: `id`, `userId`, `title`, `content`, `category`, `tags` (`String[]`), `priority`, timestamps.
- **Task**: `id`, `userId`, `title`, `description`, `category`, `priority`, `status`, `deadline`, `completedAt`, timestamps.
- **StudyMaterial**: `id`, `userId`, `name`, `originalName`, `fileSize`, `fileSizeFormatted`, `mimeType`, `uploadDate`, `textSnippet`, `fullText`, `pageCount`, `tags` (`String[]`), `isAnalyzed`, `contentHash`, `fileUrl`, `s3Key`.
- **Quiz**: `id`, `userId`, `title`, `sourceType`, `sourceTitle`, `questions` (`Json`), `bestScore`, `createdAt`.
- **FlashcardDeck**: `id`, `userId`, `title`, `sourceType`, `sourceTitle`, `cards` (`Json`), `createdAt`.
- **DocumentChunk**: `id`, `userId`, `sourceId`, `sourceTitle`, `sourceType`, `pageNumber`, `chunkIndex`, `content`, `embedding` (`Float[]`), `createdAt`.

### Express Backend SQLite Schema (`backend/prisma/schema.prisma`)
- Models: `User`, `Note`, `Task` (`TaskStatus`: `TODO`, `IN_PROGRESS`, `COMPLETED`; `TaskPriority`: `LOW`, `MEDIUM`, `HIGH`), `StudyMaterial`, `Quiz`, `Flashcard`.

---

## 7. API Endpoints Reference

### Express Backend (`http://localhost:5000`)
- `GET /api/health` — API health status
- `POST /api/auth/register` — Register user (returns user + JWT)
- `POST /api/auth/login` — Login user (returns user + JWT)
- `GET /api/auth/me` — Get current user profile (Bearer token required)
- `GET /api/dashboard` — Aggregated dashboard metrics (Protected)
- `GET / POST /api/notes` & `GET / PATCH / DELETE /api/notes/:id` — Notes CRUD (Protected, Zod validated)
- `GET / POST /api/tasks` & `GET / PATCH / DELETE /api/tasks/:id` — Tasks CRUD (Protected, Zod validated)
- `GET / POST /api/materials` & `GET / DELETE /api/materials/:id` — Material upload & retrieval (Protected, Multer)
- `GET / POST /api/quizzes` & `DELETE /api/quizzes/:id` — Quizzes CRUD (Protected)
- `GET / POST /api/flashcards` & `DELETE /api/flashcards/:id` — Flashcards CRUD (Protected)
- `POST /api/ai-summarizer/*` & `POST /api/study-assistant/ask` — Backend AI endpoints (Protected)

### Next.js API Routes (`http://localhost:3000`)
- `GET /api/health` — Health check
- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`
- `GET / POST /api/notes`, `PATCH / DELETE /api/notes/[id]` (validated via `src/lib/api-validation.ts`)
- `GET / POST /api/tasks`, `PUT / PATCH / DELETE /api/tasks/[id]` (validated via `src/lib/api-validation.ts`)
- `GET / POST /api/materials`, `PUT / DELETE /api/materials/[id]`, `POST /api/materials/[id]/re-extract`
- `GET / POST /api/quizzes`, `DELETE /api/quizzes/[id]`
- `GET / POST /api/flashcards`, `DELETE /api/flashcards/[id]`
- `GET /api/dashboard`
- `POST /api/pdf-extract` — Server-side PDF text & OCR extraction
- `POST /api/ai` — Unified AI endpoint (`summarize`, `generateQuiz`, `generateFlashcards`, `chat`, `planGoal`)

---

## 8. Setup, Deployment & Testing Guide

### Local Development
```bash
npm install
npm run backend:install
npm run prisma:generate
npm --prefix backend run db:generate
npm run dev
```
- Frontend runs at `http://localhost:3000`
- Express Backend runs at `http://localhost:5000`

### Production Build
```bash
npm run backend:build
npm run build
npm run start
```

### Verification Summary
- **TypeScript Compilation**: `npx tsc --noEmit` (frontend) and `npm run backend:build` (backend) both pass with exit code `0`.
- **Full-Stack E2E API Suite**: Verified health endpoints (`3000`, `5000`), JWT authentication (`401` guard + login), Notes CRUD & Simple Format conversion, Tasks CRUD & status lifecycle, 7 PDF Materials & content-based tags, Dashboard stats, `400`/`404` API validation/error handling on both Next.js and Express, and all 5 AI actions via `/api/ai`.
