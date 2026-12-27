# Caseleaf AI — Beginner Setup & Handover Guide

This guide explains how to run, connect, deploy, and troubleshoot **Caseleaf AI** in plain language. No command-line expertise is assumed.

---

## 1. What is in this project?

Caseleaf AI is a single web application built with:
- **React + TypeScript + Tailwind CSS** for the responsive legal research workspace (forest green, crisp white, subtle antique gold).
- **Express server routes** (`server.ts`) inside the same project for secure file handling, verification, exports, job processing, and Gemini calls — no separate backend server required.
- **Supabase** for user accounts, PostgreSQL database, vector search (`pgvector`), row-level security, and private file storage.
- **Google Gen AI SDK (`@google/genai`)** for Indian legal document review, vision reading on unclear scans, audio transcription, embeddings, and cited answers.
- **PDF.js** for opening original PDF pages in the right-hand source viewer with text highlighting.

> **Important note on framework:** Because this workspace started as a Vite + React + Express project, Caseleaf AI preserves that configuration so it builds and previews cleanly without breaking existing files. All secrets remain server-side in `/api/*` routes. If you later want to migrate the UI routes into Next.js App Router on Vercel, the `SETUP.sql`, API logic, and verification layer carry over directly.

---

## 2. The exact four environment variables

Never paste API keys into chat, screenshots, or Git files. Add these four variables in **exactly this order** inside your hosting dashboard (for example **Vercel → Project → Settings → Environment Variables**):

1. `NEXT_PUBLIC_SUPABASE_URL` — **Public** (safe for the browser). Your Supabase project URL (`https://xxxx.supabase.co`).
2. `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` — **Public** (safe for the browser). Your Supabase anon/publishable key.
3. `SUPABASE_SECRET_KEY` — **Server-only** (never expose to the browser). Your Supabase service role/secret key for privileged background job processing and purge tasks.
4. `GEMINI_API_KEY` — **Server-only** (never expose to the browser). Your Google Gemini API key.

A blank template is saved in `.env.example`. Your `.gitignore` already blocks real `.env` files from being uploaded to Git.

---

## 3. Step-by-step Supabase setup

1. Create a free project at **supabase.com**.
2. Open **SQL Editor → New Query**.
3. Copy the entire contents of `SETUP.sql` from this project folder, paste it into the SQL Editor, and click **Run**.
   - This creates all tables, enables `pgvector`, adds full-text and vector indexes, enforces row-level security on every table, and creates two **private** storage buckets: `caseleaf-originals` and `caseleaf-exports`.
4. Open **Authentication → URL Configuration**:
   - Set **Site URL** to your live app URL (for example `https://your-app.vercel.app`).
   - Add your local preview URL under **Redirect URLs** if testing email confirmation and password reset locally.
5. Open **Project Settings → API** and copy:
   - Project URL → `NEXT_PUBLIC_SUPABASE_URL`
   - Publishable / anon key → `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
   - Secret / service_role key → `SUPABASE_SECRET_KEY`

---

## 4. What happens before Supabase keys are connected?

If you run Caseleaf AI **without live keys**:
- The app still starts and builds cleanly.
- It uses a built-in **Local Preview Workspace** (clearly labeled in Settings) with a fictional Indian commercial dispute sample case (**Mehta Agro Logistics Pvt. Ltd. v. Deccan Cold Chain LLP**).
- The sample case deliberately includes **contradictory evidence** across an executed draft agreement, a noisy scanned addendum, an unsigned invoice with a missing price, and a lawyer's chronology note so you can test citations, scan warnings, opposing arguments, and follow-up questions immediately.
- User accounts created in Local Preview Mode use salted `scrypt` password hashing inside the server process so you can test registration, sign-in, and strict cross-user isolation without exposing secrets. **Local Preview Mode data resets when the server restarts.** Connecting Supabase enables durable database persistence, real confirmation emails, and private cloud storage.

---

## 5. Setting up Gemini

1. Get a Gemini API key from **Google AI Studio** and save it as `GEMINI_API_KEY` in your hosting Secrets / Environment Variables panel.
2. Open **Settings** inside Caseleaf AI:
   - Click **Discover Models** to list models compatible with your account.
   - Select your preferred model (default: `gemini-helium`).
   - Click **Test Connection** to confirm live access.
3. If `GEMINI_API_KEY` is missing, rate-limited, or invalid:
   - Caseleaf AI clearly reports that the model is unavailable and shows the exact safe error reason.
   - It never invents fake AI answers. Instead, you can click **Run Local Search** to search indexed clauses by keyword while fixing your key or quota.

---

## 6. Background jobs & scheduled website refresh

Document indexing, Gemini vision reading on scanned pages, audio transcription, embeddings, and website refreshes run through a **persistent, resumable job queue** (`ingestion_jobs` table in `SETUP.sql`):
- Jobs run in bounded batches with up to 3 automatic retries and clear progress states (`queued → processing → ready` or `needs_review` / `error`).
- A document is only marked **Ready** after extraction and indexing succeed.
- When a document is deleted, it is disabled **immediately** so it cannot be retrieved or cited, and derived chunks/pages are purged.
- On Vercel or a server host, configure a scheduled job (cron) to call `POST /api/jobs/run` every 1–5 minutes with your authenticated admin/cron session if you want automatic refreshes while no user is actively browsing.

---

## 7. Quotas & cost awareness

- **Free Gemini tier**: Good for testing short PDFs and chat. Large scanned PDFs, embeddings, or audio transcription may hit rate limits (`429 RESOURCE_EXHAUSTED`). Switch to a billing-enabled key in Google AI Studio if needed.
- **Supabase free tier**: Includes 500 MB database and 1 GB private storage. Keep uploaded files under 50 MB each (enforced automatically by the server and bucket policy).
- **Audio & video**: Large files take longer to transcribe; compress long recordings when possible.

---

## 8. Troubleshooting

- **"Model unavailable" in chat**: Check `GEMINI_API_KEY` in your host's Environment Variables, then click **Test Connection** in Settings. Use **Local Search** in the meantime.
- **Uploads fail**: Check that `SETUP.sql` ran completely and both buckets (`caseleaf-originals`, `caseleaf-exports`) appear under **Storage** as **Private**.
- **Email confirmation link opens the wrong page**: Update **Site URL** in **Supabase → Authentication → URL Configuration**.
- **Deleted document still appears in browser**: Refresh the page; the server disables it immediately on deletion and blocks it from search, history lookups, previews, citations, and exports.
- **Web import blocked**: Caseleaf AI blocks private/local network addresses (like `localhost`, `127.0.0.1`, `10.x.x.x`, `169.254.169.254`) to keep your server safe. Only authorised public `http`/`https` pages and sitemaps are allowed.

---

## 9. Handover checklist

- [ ] Run `SETUP.sql` in a fresh Supabase project
- [ ] Set Supabase Auth **Site URL** and redirect URLs
- [ ] Add all 4 env vars in exact order (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `GEMINI_API_KEY`)
- [ ] Verify private buckets (`caseleaf-originals`, `caseleaf-exports`) are **not** public
- [ ] Test email signup, confirmation, sign-in, and password reset with a real inbox
- [ ] Click **Discover Models** and **Test Connection** in Settings
- [ ] Upload a real scanned PDF, verify OCR flags and citation highlights in PDF.js
- [ ] Export a cited PDF and DOCX memo and verify references match the source pages
- [ ] Configure a cron call for scheduled website source refreshes if desired
- [ ] Confirm `.env` is excluded from Git (only `.env.example` committed)
