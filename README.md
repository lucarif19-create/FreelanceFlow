# FreelanceFlow

A deadline-first project manager for a solo freelancer. Single-user v1, email + password auth, in-app reminders only.

## Stack

- **API**: Node 20 + TypeScript + Fastify, `pg` (raw SQL), deployed as a Vercel serverless function (`api/index.ts`).
- **Web**: React 18 + Vite + TanStack Query + React Router + Tailwind, built to `web/dist` and served by Vercel.
- **DB**: PostgreSQL 16 (Neon free tier). Schema in `api/migrations/001_init.sql`.

## Layout

```
api/
  index.ts            Vercel serverless entry (wraps the Fastify app)
  src/app.ts          All routes: auth, clients, projects, tasks, dashboard
  src/server.ts       Local dev server
  src/migrate.ts      Applies api/migrations/*.sql in order
  migrations/001_init.sql
web/
  src/                React app (pages/, api.ts, ui.tsx, App.tsx)
vercel.json           Build + rewrites (SPA fallback, /api/* -> function)
```

## Local development

```bash
# 1. Postgres (any local instance)
createdb freelanceflow

# 2. API
npm install
DATABASE_URL=postgres://postgres:postgres@localhost:5432/freelanceflow npm run migrate
DATABASE_URL=postgres://postgres:postgres@localhost:5432/freelanceflow npm run dev:api   # :3001

# 3. Web (proxies /api to :3001)
cd web && npm install && npm run dev   # :5173
```

## Deploy to Vercel (free tier)

1. Create a free Postgres database (Neon) and copy its connection string.
2. In Vercel: **Add New → Project → Import** `lucarif19-create/FreelanceFlow`.
3. Set the environment variable `DATABASE_URL` (Production + Preview). Optionally `PG_POOL_MAX=3`.
4. Deploy. The build runs `cd web && npm install && npm run build`; `vercel.json` rewrites `/api/*` to `api/index.ts` and everything else to `index.html`.
5. Run the migration once against the hosted database:
   ```bash
   DATABASE_URL='postgres://...' npm run migrate
   ```
6. Open `https://<project>.vercel.app` and register the first account.

## Notes / known gaps

- **Password reset email is not wired.** `POST /api/v1/auth/password/forgot` creates a token and logs it server-side; no email provider (Resend) is configured yet. Add `RESEND_API_KEY` + sender and send the link in that handler.
- **Scheduled housekeeping is not wired.** The 30-day purge of soft-deleted rows and expired session cleanup need a cron (Vercel Cron or Neon `pg_cron`).
- **Sessions** are server-side rows in `sessions`; cookie is `HttpOnly; Secure; SameSite=Lax`, CSRF via double-submit `ff_csrf` + `X-CSRF-Token`.
- **Concurrency**: `PATCH` and status endpoints require `If-Match: "<version>"`; mismatch returns 409.
