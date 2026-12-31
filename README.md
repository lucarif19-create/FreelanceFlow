# FreelanceFlow

A deadline-first project manager for a solo freelancer. Single-user v1, email + password auth, in-app reminders only.

## Stack

- **API**: Node 20 + TypeScript + Fastify, `pg` (raw SQL), deployed as a Netlify Function (`netlify/functions/api.ts`) or a Vercel serverless function (`api/index.ts`).
- **Web**: React 18 + Vite + TanStack Query + React Router + Tailwind, built to `web/dist` and served as a static site.
- **DB**: PostgreSQL (Supabase free tier or Neon). Schema in `api/migrations/001_init.sql`.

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
netlify/functions/api.ts   Netlify Function entry (wraps the Fastify app)
netlify.toml          Netlify build, redirects and function settings
vercel.json           Vercel build + rewrites (kept; harmless)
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

## Deploy to Netlify (free tier)

`netlify.toml` already carries the build settings, so importing the repo is enough.

1. In Netlify: **Add new site → Import an existing project → GitHub** → pick `lucarif19-create/FreelanceFlow`, branch `main`.
2. Build settings (read from `netlify.toml`, no need to type them):
   - **Build command**: `npm install && cd web && npm install && npm run build`
   - **Publish directory**: `web/dist`
   - **Functions directory**: `netlify/functions`
   - **Node version**: `20` (set via `NODE_VERSION` in `netlify.toml`)
3. Environment variables (Site configuration → Environment variables), for **Production** and **Deploy previews**:

   | Variable | Required | Value |
   |---|---|---|
   | `DATABASE_URL` | yes | the Supabase **pooler** connection string, e.g. `postgresql://postgres.<ref>:<password>@aws-1-<region>.pooler.supabase.com:5432/postgres?sslmode=require` |
   | `NODE_VERSION` | yes | `20` |
   | `PG_POOL_MAX` | no | `3` (default) |

   Use the pooler host (port 5432), not the direct `db.<ref>.supabase.co` host — serverless functions open many short-lived connections. Keep `?sslmode=require` on the URL: the function adds `uselibpqcompat=true` so TLS stays on but the managed certificate chain is accepted.
4. Deploy. `netlify.toml` redirects `/api/*` to the `api` function and everything else to `/index.html` (SPA fallback).
5. Run the migration once against the hosted database (already applied for the current Supabase project):
   ```bash
   psql "$DATABASE_URL" -f api/migrations/001_init.sql
   ```
   or, with the app's migration runner:
   ```bash
   DATABASE_URL='postgresql://...' npm run migrate
   ```
6. Open `https://<site>.netlify.app` and register the first account.

The Vercel config (`vercel.json`, `api/index.ts`) is kept and harmless; Netlify ignores it.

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
