# Recruiter AI — C2C Job Discovery & Email Automation Platform

A full-stack C2C (Corp-to-Corp) recruiting and bench-sales workbench built with **React**, **Vite**, **Tailwind CSS**, **Node.js**, **Express.js**, **SQLite (`better-sqlite3`)**, **LinkedIn OpenID Connect**, **Google Gemini AI (`@google/genai`)**, and **Gmail SMTP / Read-Only IMAP (`nodemailer`, `imapflow`)**.

---

## Project Overview

Recruiter AI streamlines technical C2C recruiting workflows in a safeguarded **Manual Review Mode**:
1. Discovers relevant contract/C2C opportunities from permitted public job boards and manual post imports using structured AI extraction.
2. Validates recruiter contacts strictly from source evidence and isolates demo, test-data, no-reply, and RFC 2606 / 6761 reserved domains.
3. Stores candidate profiles alongside PDF/DOCX resumes, evaluates AI candidate-to-job match scores, and generates non-fabricated, versioned ATS resumes with PDF/DOCX export.
4. Drafts tailored outreach and 7-day follow-up emails, enforces truthfulness/compliance checks, requires explicit human confirmation prior to Gmail SMTP dispatch, and synchronizes replies via read-only IMAP.

---

## Key Features

- **Dashboard, Outreach Analytics & Audit Logs**: Real-time SQLite counters (`Posts Found`, `Recruiters Found`, `Candidates`, `Emails Sent`, `Pending Emails`, `Failed`, `Replied`, `Followed Up`, `Response Rate`) excluding sample/`Test Data` rows, full event audit history (`activity_logs`), and downloadable HTML analytics reports.
- **LinkedIn OpenID Connect OAuth 2.0**: Backend-managed token exchange (`openid`, `profile`, `email`) with timing-safe `state` validation, SQLite session persistence, HTTP-only cookies, and disconnect revocation.
- **Real C2C Job Discovery & Strict Classification**: Queries Remotive, Jobicy, Arbeitnow, and Hacker News Hiring APIs plus manual text/URL import; enforces explicit `C2C`/`Corp-to-Corp` evidence before classifying as `C2C` (distinguishing `W2`, `Full-Time`, `Contract`, `Bench Sales`, `Hotlist`, and `Unknown`), avoids `Java` vs. `JavaScript` confusion, and deduplicates via SHA-256 `content_hash` and `source_url`.
- **Recruiter Lead Extraction & Outreach Gatekeeping**: Saves only verbatim source-present recruiter emails and marks sample, `Test Data`, automated `noreply`, and reserved-domain contacts as `Blocked`.
- **Candidate Management, Matching & ATS Customization**: Full CRUD with validated PDF/DOCX uploads (5 MB limit, magic-byte check), plain-text extraction (`pdf-parse`, `mammoth`), factual empty-field backfill, 0–100% Gemini job matching, versioned ATS resume generation, inline editing, PDF (`pdfkit`) & DOCX (`docx`) export, and original resume preservation.
- **AI Resilience & Anti-Fabrication Controls**: Centralized retry handler (max 3 retries, exponential backoff + jitter, `Retry-After` support) across Gemini fallback models and optional OpenAI-compatible fallback AI provider; blocks fabricated skills, unverified experience years, unresolved placeholders, and C2C framing on non-C2C jobs.
- **Gmail SMTP Sending, History, Threading Follow-Ups & IMAP Reply Sync**: Verifies backend `.env` Gmail credentials (`Test Connection` + owner-only test email), attaches customized resume PDFs or preserved originals automatically, supports CC/BCC, prevents duplicate sends (`409`), tracks delivery states (`Pending`, `Sent`, `Failed`, `Replied`, `Followed Up`), generates 7-day `In-Reply-To`/`References` follow-up drafts, and syncs replies read-only from Gmail `INBOX`.

---

## Technology Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, Vite 8, React Router DOM 7, Tailwind CSS 4 (`@tailwindcss/vite`), Axios, Lucide React |
| **Backend** | Node.js (ESM), Express 5, SQLite (`better-sqlite3`), Multer, CORS, dotenv |
| **AI & Documents** | `@google/genai` (default `gemini-3.5-flash-lite`), `pdf-parse`, `mammoth`, `pdfkit`, `docx` |
| **Email & Auth** | `nodemailer` (Gmail SMTP), `imapflow` (read-only Gmail IMAP), LinkedIn OAuth 2.0 OpenID Connect |
| **Tooling & QA** | `concurrently`, `oxlint`, Node built-in test runner (`node --test`), `supertest` |

---

## System Architecture

```text
Recruiter-AI/
├── src/
│   ├── components/            # Layout (Sidebar, Header, DashboardLayout) & reusable UI
│   ├── context/               # LinkedIn OAuth state provider
│   ├── data/                  # Navigation config & clearly labelled Demo Data
│   ├── pages/                 # Dashboard, LinkedIn, Find Posts, Recruiter Leads,
│   │                          # Candidates, Email Outreach, Activity Logs, Settings
│   ├── services/              # Axios API client (`src/services/api.js`)
│   └── utils/                 # Badge display helpers & AI progress hook
├── server/
│   ├── config/env.js          # Backend environment loader (secrets stay server-side)
│   ├── controllers/           # Route request/response handlers
│   ├── database/              # SQLite connection, schema & non-destructive migrations, seeding
│   ├── middleware/            # JSON/payload validators, Multer resume checks, error handler
│   ├── routes/                # Express routers mounted under `/api`
│   ├── services/              # Gemini resilience, discovery, classification, parsing, matching,
│   │                          # compliance validation, Gmail SMTP/IMAP, outreach, OAuth, logs
│   └── tests/                 # API, mocked SMTP/IMAP, resilience, SSR UI, and E2E tests
├── .env.example               # Placeholder environment variable template
└── .gitignore                 # Excludes .env, DB files, uploads, node_modules, build artifacts
```

---

## Installation & Setup Instructions

1. **Install dependencies**
   ```bash
   npm install
   ```

2. **Configure environment variables**
   Copy `.env.example` to `.env` and populate your local values (`.env` is excluded from Git):
   ```bash
   cp .env.example .env
   ```

3. **Start frontend and backend together**
   ```bash
   npm run dev:all
   ```
   - Frontend: `http://localhost:5173`
   - Backend API: `http://localhost:5000/api`

4. **Enable Gmail SMTP (Optional for Live Manual Sending)**
   - Set `GMAIL_USER` and a 16-character Google App Password in `GMAIL_APP_PASSWORD` inside `.env`.
   - Open **Settings → Gmail SMTP & IMAP Integration** and click **Test Connection** before using **Approve & Send Email**.

5. **Run Verification Commands**
   ```bash
   npm run test:api   # Backend unit, integration, mocked SMTP/IMAP, E2E & SSR UI suites
   npm run lint       # Oxlint across frontend and backend
   npm run build      # Vite production frontend build (`dist/`)
   ```

---

## Environment Variables

All secrets are stored exclusively in `.env` on the backend and are never returned to the browser. See [.env.example](./.env.example).

| Variable | Description | Default / Example |
| --- | --- | --- |
| `NODE_ENV` | Runtime environment (`development` / `production`) | `development` |
| `PORT` | Express API port | `5000` |
| `CORS_ORIGIN` / `FRONTEND_URL` | Allowed frontend origin | `http://localhost:5173` |
| `VITE_API_BASE_URL` | Frontend Axios base URL (`/api` for same-origin prod) | `http://localhost:5000/api` |
| `SERVE_FRONTEND` | Serve built Vite `dist/` from Express in production | `true` |
| `DB_PATH` | SQLite database file path (use persistent disk in prod) | `./server/data/recruiter-ai.db` |
| `RESUME_UPLOAD_DIR` | Resume upload directory (use persistent disk in prod) | `./server/uploads/resumes` |
| `LINKEDIN_CLIENT_ID` | LinkedIn Developer App Client ID | `your_linkedin_client_id` |
| `LINKEDIN_CLIENT_SECRET` | LinkedIn App Client Secret (backend only) | `your_linkedin_client_secret` |
| `LINKEDIN_REDIRECT_URI` | OAuth 2.0 callback URL | `http://localhost:5000/api/auth/linkedin/callback` |
| `SESSION_SECRET` | Secret key for session cookies | Random secret string |
| `GEMINI_API_KEY` | Google Gemini API key (backend only) | `your_gemini_api_key` |
| `GEMINI_MODEL` | Primary Gemini model | `gemini-3.5-flash-lite` |
| `GEMINI_FALLBACK_MODELS` | Comma-separated fallback Gemini models | `gemini-2.5-flash-lite,gemini-2.5-flash` |
| `AI_FALLBACK_PROVIDER` | Optional secondary AI provider label | *(empty)* |
| `AI_FALLBACK_API_URL` | OpenAI-compatible chat completions URL | *(empty)* |
| `AI_FALLBACK_API_KEY` | Secondary provider API key (backend only) | *(empty)* |
| `AI_FALLBACK_MODEL` | Secondary provider model ID | *(empty)* |
| `GMAIL_USER` | Account owner Gmail address (restricts OAuth connection) | `your_gmail_address@gmail.com` |
| `GOOGLE_CLIENT_ID` | Google Cloud OAuth 2.0 Client ID | `your_google_oauth_client_id` |
| `GOOGLE_CLIENT_SECRET` | Google Cloud OAuth 2.0 Client Secret (backend only) | `your_google_oauth_client_secret` |
| `GOOGLE_REDIRECT_URI` | Google OAuth callback URL | `http://localhost:5000/api/auth/google/callback` |
| `TOKEN_ENCRYPTION_KEY` | Optional AES-256 encryption secret for OAuth tokens | *(falls back to secret)* |
| `GMAIL_APP_PASSWORD` | Optional local-only App Password for dev SMTP/IMAP | *(empty)* |
| `GMAIL_SMTP_HOST` / `PORT` / `SECURE` | Local dev Gmail SMTP fallback settings | `smtp.gmail.com` / `465` / `true` |
| `GMAIL_IMAP_HOST` / `PORT` / `SECURE` | Local dev Gmail IMAP fallback settings | `imap.gmail.com` / `993` / `true` |
| `EMAIL_DEFAULT_CC` / `EMAIL_DEFAULT_BCC` | Optional default CC/BCC addresses | *(empty)* |
| `FOLLOW_UP_DAYS` | Days without reply before follow-up eligibility | `7` |

---

## API Documentation

All endpoints are mounted under `/api`.

- **Health & Analytics**
  - `GET /api/health` — Service & SQLite health check.
  - `GET /api/dashboard/stats` — Live metrics, delivery/reply counts, follow-ups due, response rate.
  - `GET /api/dashboard/report` — Downloadable standalone HTML analytics report.
  - `GET /api/activity-logs` — Recent platform audit events.
- **LinkedIn & Google Gmail OAuth 2.0**
  - `GET /api/auth/linkedin/login` — Redirects to LinkedIn OpenID Connect authorization.
  - `GET /api/auth/linkedin/callback` — Validates `state`, exchanges code on backend, sets session cookie.
  - `GET /api/auth/linkedin/status` — Safe connection status & member profile (no access token returned).
  - `POST /api/auth/linkedin/disconnect` — Clears session and invalidates stored token.
  - `GET /api/auth/google/connect`, `GET /api/auth/google/login` — Initiates Gmail OAuth 2.0 (`gmail.send`, `gmail.readonly`) with CSRF state protection.
  - `GET /api/auth/google/callback` — Validates `state`, verifies owner email matches `GMAIL_USER`, stores encrypted OAuth tokens in SQLite.
  - `GET /api/auth/google/status`, `POST /api/auth/google/disconnect` — Safe Gmail OAuth connection status and token revocation.
- **Job Posts & Search**
  - `GET /api/posts`, `GET /api/posts/:id`, `POST /api/posts`, `DELETE /api/posts/:id` — Filtered job CRUD (`q`, `keyword`, `last24Hours`, `usOnly`, `c2cOnly`, `includeSample`).
  - `GET /api/posts/discovery/sources` — Lists permitted public API sources.
  - `POST /api/posts/discover` — Discovers & classifies public posts using Gemini AI.
  - `POST /api/posts/import` — Extracts & imports pasted job post text / URL via Gemini AI.
  - `POST /api/posts/revalidate` — Non-destructively revalidates existing posts against source rules.
  - `GET /api/search`, `GET /api/search/keywords` — Combined post + recruiter search and supported keywords.
- **Recruiters**
  - `GET /api/recruiters`, `GET /api/recruiters/:id`, `POST /api/recruiters`, `DELETE /api/recruiters/:id` — Recruiter leads with backend-enforced `outreachEligible` and `outreachBlocked` flags.
- **Candidates, Matching & ATS Resumes**
  - `GET /api/candidates`, `GET /api/candidates/:id`, `POST /api/candidates`, `PUT /api/candidates/:id`, `PATCH /api/candidates/:id`, `DELETE /api/candidates/:id` — Candidate CRUD with PDF/DOCX multipart upload.
  - `GET /api/candidates/:id/resume` — Downloads preserved original resume file.
  - `POST /api/candidates/:id/extract-resume` — Extracts factual resume profile via Gemini AI.
  - `GET /api/candidates/:id/matches`, `POST /api/candidates/:id/match` — Persisted & live candidate-to-job matching.
  - `GET /api/candidates/:id/resumes`, `POST /api/candidates/:id/resumes/generate`, `PUT /api/candidates/:id/resumes/:resumeId`, `GET /api/candidates/:id/resumes/:resumeId/export?format=pdf|docx` — Versioned ATS resume generation, editing, and export.
- **Email Outreach, Gmail SMTP/IMAP & Follow-Ups**
  - `GET /api/outreach/status`, `POST /api/outreach/validate` — Recruiter eligibility & recruiter-job association checks.
  - `GET /api/outreach/gmail/status`, `PUT /api/outreach/gmail/settings`, `POST /api/outreach/gmail/test-connection`, `POST /api/outreach/gmail/test-email` — Gmail verification, CC/BCC preferences, and owner-only test email.
  - `GET /api/outreach/drafts`, `POST /api/outreach/drafts/generate`, `POST /api/outreach/drafts`, `PATCH /api/outreach/drafts/:id`, `PATCH /api/outreach/drafts/:id/approve`, `PATCH /api/outreach/drafts/:id/reject`, `DELETE /api/outreach/drafts/:id` — Draft generation, compliance validation, manual review queue, and deletion.
  - `POST /api/outreach/send`, `POST /api/outreach/drafts/:id/send` — Explicitly confirmed one-click send with PDF/original resume attachment and duplicate prevention.
  - `GET /api/outreach/follow-ups`, `POST /api/outreach/follow-ups/:id/generate` — 7-day follow-up eligibility & threaded draft generation.
  - `POST /api/outreach/replies/sync` — Read-only Gmail IMAP inbox synchronization.

---

## Differences Between Original C2C Specification & Current Implementation

| Area | Original Early Concept | Current Implementation |
| --- | --- | --- |
| **LinkedIn Integration** | Automated browsing/scraping of LinkedIn feed posts | **Disabled for compliance.** Uses official OpenID Connect (`openid`, `profile`, `email`) for authentication only; job discovery uses permitted public APIs (`Remotive`, `Jobicy`, `Arbeitnow`, `HN Algolia`) and manual post import. |
| **Email Automation** | Background unattended bulk email sending | **Requires explicit manual approval.** Live sending stays disabled until Gmail SMTP passes `Test Connection`, and every outreach or follow-up email requires user review & confirmation in the UI (`Approve & Send Email`). |
| **Contract Classification** | Broad keyword matching treating contract posts as C2C | Strict evidence-based classification distinguishing explicit `C2C`/`Corp-to-Corp` from `Contract`, `W2`, `Full-Time`, `Bench Sales`, `Hotlist`, and `Unknown`, plus separating `Java` from `JavaScript`. |
| **Candidate Workflow** | Free-text candidate notes only | Expanded to full Candidate Management (`candidates`), validated PDF/DOCX uploads, original resume preservation, factual AI matching (`0–100%`), versioned ATS resume editing & PDF/DOCX export. |
| **Outreach Safety** | Basic email draft generation | Enforces candidate/context requirement, recruiter-to-job association checks, anti-fabrication & placeholder blocking, `"Hi Hiring Team"` greeting fallback, duplicate submission prevention (`409`), and blocking of `Test Data`/no-reply/reserved domains. |

---

## Current Limitations

- **Explicit user approval & manual sync**: Emails are never dispatched automatically by background cron jobs, and IMAP reply synchronization is triggered manually via **Sync Replies** (`POST /api/outreach/replies/sync`).
- **Gmail credentials prerequisites**: Live SMTP/IMAP requires 2-Step Verification and a Google App Password (`GMAIL_APP_PASSWORD`) plus IMAP enabled on the Gmail account.
- **External API & key dependency**: Discovery and AI extraction/generation require outbound HTTPS access and a valid `GEMINI_API_KEY` (with optional fallback provider configured).
- **Local Consulting Profile state**: `Consulting Profile` fields on the Settings page live in local React component state; Gmail CC/BCC defaults and operational records persist in SQLite.
- **Scanned PDF resumes**: Image-only PDFs without embedded text layers produce empty extracted text because OCR is not integrated.

---

## Production Deployment Guide

Because **Recruiter AI** stores operational data in SQLite (`better-sqlite3`) and candidate PDF/DOCX uploads on disk, deploy both frontend and backend as a single-origin Node service backed by a persistent disk (recommended low-cost option: **Render Web Service with Persistent Disk**, or **Railway / Fly.io** using the included [Dockerfile](./Dockerfile)). Server-less hosts without persistent volumes are not suitable for local SQLite storage.

### Option A: Low-Cost Single-Origin Deployment on Render (Recommended)

A ready-to-use Blueprint is provided in [render.yaml](./render.yaml) (configured for `Starter` tier + 1 GB Persistent Disk mounted at `/var/data`):

1. Push the repository to GitHub (already completed if deploying from your repo).
2. In the **Render Dashboard**, choose **New → Blueprint** and connect your GitHub repository (`vimal8533/Recruiter-AI`). Render reads [render.yaml](./render.yaml):
   - **Build Command**: `npm ci && npm run build`
   - **Start Command**: `npm start`
   - **Health Check Path**: `/api/health`
   - **Persistent Disk**: Mounted at `/var/data` (`DB_PATH=/var/data/recruiter-ai.db`, `RESUME_UPLOAD_DIR=/var/data/uploads/resumes`)
3. Set the required secret environment variables in Render (**Environment** tab — see [.env.production.example](./.env.production.example)):
   - `CORS_ORIGIN`: `https://<your-service>.onrender.com`
   - `FRONTEND_URL`: `https://<your-service>.onrender.com`
   - `LINKEDIN_REDIRECT_URI`: `https://<your-service>.onrender.com/api/auth/linkedin/callback`
   - `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`
   - `GEMINI_API_KEY` (and optional `AI_FALLBACK_*`)
   - `GMAIL_USER`, `GMAIL_APP_PASSWORD`
   - `SESSION_SECRET` (auto-generated by `render.yaml` or set via `openssl rand -hex 32`)
4. Update your **LinkedIn Developer App → Auth → Authorized redirect URLs** to include `https://<your-service>.onrender.com/api/auth/linkedin/callback`.
5. Once live, verify:
   - `GET https://<your-service>.onrender.com/api/health` returns `{"status":"ok","database":"connected",...}`.
   - Open **Settings → Gmail SMTP & IMAP Integration** and click **Test Connection** before enabling explicit manual-approval email sending.

### Option B: Railway / Container Deployment (Docker / Fly.io / VPS)

On **Railway** (where outbound SMTP ports `465`/`587` are restricted), Gmail delivery and reply sync operate exclusively via **Gmail REST API OAuth 2.0 over HTTPS**:

1. Attach a Railway **Persistent Volume** mounted at `/var/data` so SQLite (`google_gmail_connections`, candidates, posts, outreach logs) and uploaded resumes survive redeployments.
2. Configure Railway environment variables:
   - `NODE_ENV=production`, `SERVE_FRONTEND=true`, `VITE_API_BASE_URL=/api`
   - `DB_PATH=/var/data/recruiter-ai.db`
   - `RESUME_UPLOAD_DIR=/var/data/uploads/resumes`
   - `CORS_ORIGIN=https://<your-railway-domain>`, `FRONTEND_URL=https://<your-railway-domain>`
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GMAIL_USER`
   - `GOOGLE_REDIRECT_URI=https://<your-railway-domain>/api/auth/google/callback`
   - `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, `LINKEDIN_REDIRECT_URI=https://<your-railway-domain>/api/auth/linkedin/callback`
   - `GEMINI_API_KEY`, `SESSION_SECRET`
3. Add `https://<your-railway-domain>/api/auth/google/callback` in Google Cloud Console → **Credentials → Authorized redirect URIs**.
4. Open **Settings → Gmail API OAuth 2.0 & Delivery Integration** and click **Connect Gmail**.

```bash
docker build -t recruiter-ai .
docker run -d -p 5000:5000 \
  -v recruiter_ai_data:/var/data \
  --env-file .env.production \
  recruiter-ai
```

> Never commit `.env` or `.env.production` to Git; set all secrets through your hosting provider's environment variables UI.
