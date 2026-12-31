import Fastify, { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { Pool } from 'pg';
import crypto from 'node:crypto';

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: Number(process.env.PG_POOL_MAX || 3),
  ssl: process.env.DATABASE_URL?.includes('sslmode=require') ? { rejectUnauthorized: false } : undefined,
});

const SESSION_COOKIE = 'ff_session';
const CSRF_COOKIE = 'ff_csrf';
const SESSION_DAYS = 30;

// ---------- helpers ----------
const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');
const rand = (n = 32) => crypto.randomBytes(n).toString('base64url');

function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const key = crypto.scryptSync(pw, salt, 64).toString('hex');
  return `scrypt$${salt}$${key}`;
}
function verifyPassword(pw: string, stored: string): boolean {
  const [scheme, salt, key] = stored.split('$');
  if (scheme !== 'scrypt' || !salt || !key) return false;
  const calc = crypto.scryptSync(pw, salt, 64).toString('hex');
  return crypto.timingSafeEqual(Buffer.from(calc, 'hex'), Buffer.from(key, 'hex'));
}

function parseCookies(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function setCookie(reply: FastifyReply, name: string, value: string, opts: { httpOnly?: boolean; maxAge?: number } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'SameSite=Lax', 'Secure'];
  if (opts.httpOnly) parts.push('HttpOnly');
  if (opts.maxAge !== undefined) parts.push(`Max-Age=${opts.maxAge}`);
  const prev = reply.getHeader('set-cookie');
  const arr = Array.isArray(prev) ? prev : prev ? [String(prev)] : [];
  arr.push(parts.join('; '));
  reply.header('set-cookie', arr);
}

function todayInTz(tz: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

const err = (status: number, code: string, message: string, details?: unknown) => new ApiError(status, code, message, details);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function assertUuid(v: unknown, field = 'id'): string {
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw err(400, 'VALIDATION_ERROR', `Invalid ${field}`, [{ field, message: 'must be a UUID' }]);
  return v;
}

const PROJECT_TRANSITIONS: Record<string, string[]> = {
  draft: ['active'],
  active: ['on_hold', 'completed', 'cancelled'],
  on_hold: ['active', 'cancelled'],
  completed: ['active'],
  cancelled: ['draft'],
};

const TASK_STATUSES = ['todo', 'in_progress', 'blocked', 'done'];
const PRIORITIES = ['low', 'medium', 'high'];

type Session = { userId: string; sessionId: string; timezone: string; email: string; displayName: string };

declare module 'fastify' {
  interface FastifyRequest {
    session?: Session;
  }
}

// ---------- app ----------
export function buildApp(): FastifyInstance {
  const app = Fastify({ logger: false, bodyLimit: 1_000_000 });

  app.setErrorHandler((e: any, req, reply) => {
    const correlationId = (req.headers['x-correlation-id'] as string) || rand(8);
    reply.header('x-correlation-id', correlationId);
    if (e instanceof ApiError) {
      return reply.code(e.status).send({ error: { code: e.code, message: e.message, details: e.details, correlationId } });
    }
    if (e?.statusCode === 400) {
      return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: 'Malformed request body', correlationId } });
    }
    console.error('[error]', e);
    return reply.code(500).send({ error: { code: 'INTERNAL_ERROR', message: 'Unexpected server error', correlationId } });
  });

  app.addHook('onRequest', async (req, reply) => {
    reply.header('x-correlation-id', (req.headers['x-correlation-id'] as string) || rand(8));
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
    const path = req.url.split('?')[0];
    if (path === '/api/v1/auth/login' || path === '/api/v1/auth/register' || path === '/api/v1/auth/password/forgot' || path === '/api/v1/auth/password/reset') return;
    const cookies = parseCookies(req.headers.cookie);
    const header = req.headers['x-csrf-token'];
    if (!cookies[CSRF_COOKIE] || !header || cookies[CSRF_COOKIE] !== header) {
      throw err(403, 'FORBIDDEN', 'CSRF token missing or invalid');
    }
  });

  async function loadSession(req: FastifyRequest): Promise<Session> {
    if (req.session) return req.session;
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE];
    if (!token) throw err(401, 'UNAUTHENTICATED', 'Not signed in');
    const { rows } = await pool.query(
      `SELECT s.id AS session_id, u.id AS user_id, u.timezone, u.email, u.display_name
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.deleted_at IS NULL`,
      [sha256(token)],
    );
    if (!rows[0]) throw err(401, 'UNAUTHENTICATED', 'Session expired or invalid');
    req.session = {
      sessionId: rows[0].session_id,
      userId: rows[0].user_id,
      timezone: rows[0].timezone,
      email: rows[0].email,
      displayName: rows[0].display_name,
    };
    return req.session;
  }

  async function createSession(reply: FastifyReply, userId: string) {
    const token = rand(32);
    const expires = new Date(Date.now() + SESSION_DAYS * 86400_000);
    await pool.query('INSERT INTO sessions (user_id, token_hash, expires_at) VALUES ($1,$2,$3)', [userId, sha256(token), expires]);
    setCookie(reply, SESSION_COOKIE, token, { httpOnly: true, maxAge: SESSION_DAYS * 86400 });
    setCookie(reply, CSRF_COOKIE, rand(24), { httpOnly: false, maxAge: SESSION_DAYS * 86400 });
  }

  // idempotency wrapper for POST creates
  async function idempotent(req: FastifyRequest, reply: FastifyReply, route: string, fn: () => Promise<{ status: number; body: any }>) {
    const key = req.headers['idempotency-key'] as string | undefined;
    const session = await loadSession(req);
    if (!key) {
      const r = await fn();
      return reply.code(r.status).send(r.body);
    }
    const requestHash = sha256(JSON.stringify(req.body ?? {}));
    const existing = await pool.query(
      'SELECT request_hash, response_status, response_body FROM idempotency_keys WHERE user_id=$1 AND key=$2 AND route=$3 AND expires_at > now()',
      [session.userId, key, route],
    );
    if (existing.rows[0]) {
      if (existing.rows[0].request_hash !== requestHash) throw err(409, 'IDEMPOTENCY_KEY_REUSED', 'Idempotency-Key reused with a different body');
      return reply.code(existing.rows[0].response_status).send(existing.rows[0].response_body);
    }
    const r = await fn();
    await pool.query(
      `INSERT INTO idempotency_keys (user_id, key, route, request_hash, response_status, response_body, expires_at)
       VALUES ($1,$2,$3,$4,$5,$6, now() + interval '24 hours')
       ON CONFLICT (user_id, key, route) DO NOTHING`,
      [session.userId, key, route, requestHash, r.status, JSON.stringify(r.body)],
    );
    return reply.code(r.status).send(r.body);
  }

  // ---------- health ----------
  app.get('/api/v1/health', async () => {
    await pool.query('SELECT 1');
    return { status: 'ok', time: new Date().toISOString() };
  });

  // ---------- auth ----------
  app.post('/api/v1/auth/register', async (req, reply) => {
    const b = (req.body ?? {}) as any;
    const email = String(b.email ?? '').trim().toLowerCase();
    const password = String(b.password ?? '');
    const displayName = String(b.displayName ?? '').trim();
    const timezone = String(b.timezone ?? 'UTC');
    const details: any[] = [];
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) details.push({ field: 'email', message: 'must be a valid email' });
    if (password.length < 8) details.push({ field: 'password', message: 'must be at least 8 characters' });
    if (!displayName) details.push({ field: 'displayName', message: 'is required' });
    if (details.length) throw err(400, 'VALIDATION_ERROR', 'Invalid input', details);

    const dup = await pool.query('SELECT 1 FROM users WHERE lower(email)=$1 AND deleted_at IS NULL', [email]);
    if (dup.rows[0]) throw err(409, 'CONFLICT', 'An account with this email already exists');

    const { rows } = await pool.query(
      'INSERT INTO users (email, password_hash, display_name, timezone) VALUES ($1,$2,$3,$4) RETURNING id, email, display_name, timezone, created_at',
      [email, hashPassword(password), displayName, timezone],
    );
    await createSession(reply, rows[0].id);
    return reply.code(201).send({ user: rows[0] });
  });

  app.post('/api/v1/auth/login', async (req, reply) => {
    const b = (req.body ?? {}) as any;
    const email = String(b.email ?? '').trim().toLowerCase();
    const password = String(b.password ?? '');
    const { rows } = await pool.query(
      'SELECT id, email, display_name, timezone, password_hash FROM users WHERE lower(email)=$1 AND deleted_at IS NULL',
      [email],
    );
    if (!rows[0] || !verifyPassword(password, rows[0].password_hash)) throw err(401, 'UNAUTHENTICATED', 'Invalid email or password');
    await createSession(reply, rows[0].id);
    return { user: { id: rows[0].id, email: rows[0].email, display_name: rows[0].display_name, timezone: rows[0].timezone } };
  });

  app.post('/api/v1/auth/logout', async (req, reply) => {
    const s = await loadSession(req);
    await pool.query('UPDATE sessions SET revoked_at = now() WHERE id=$1', [s.sessionId]);
    setCookie(reply, SESSION_COOKIE, '', { httpOnly: true, maxAge: 0 });
    return reply.code(204).send();
  });

  app.get('/api/v1/auth/me', async (req, reply) => {
    const s = await loadSession(req);
    const cookies = parseCookies(req.headers.cookie);
    if (!cookies[CSRF_COOKIE]) setCookie(reply, CSRF_COOKIE, rand(24), { httpOnly: false, maxAge: SESSION_DAYS * 86400 });
    const { rows } = await pool.query('SELECT id, email, display_name, timezone, created_at FROM users WHERE id=$1', [s.userId]);
    return { user: rows[0] };
  });

  app.patch('/api/v1/auth/me', async (req, reply) => {
    const s = await loadSession(req);
    const b = (req.body ?? {}) as any;
    const sets: string[] = [];
    const vals: any[] = [];
    if (b.displayName !== undefined) {
      if (!String(b.displayName).trim()) throw err(400, 'VALIDATION_ERROR', 'displayName cannot be empty');
      vals.push(String(b.displayName).trim()); sets.push(`display_name=$${vals.length}`);
    }
    if (b.timezone !== undefined) {
      try { new Intl.DateTimeFormat('en-US', { timeZone: String(b.timezone) }); } catch { throw err(400, 'VALIDATION_ERROR', 'Invalid timezone'); }
      vals.push(String(b.timezone)); sets.push(`timezone=$${vals.length}`);
    }
    if (!sets.length) throw err(400, 'VALIDATION_ERROR', 'No writable fields provided');
    vals.push(s.userId);
    const { rows } = await pool.query(`UPDATE users SET ${sets.join(', ')}, updated_at=now() WHERE id=$${vals.length} RETURNING id, email, display_name, timezone`, vals);
    return { user: rows[0] };
  });

  app.post('/api/v1/auth/password/forgot', async (req, reply) => {
    const b = (req.body ?? {}) as any;
    const email = String(b.email ?? '').trim().toLowerCase();
    const { rows } = await pool.query('SELECT id FROM users WHERE lower(email)=$1 AND deleted_at IS NULL', [email]);
    if (rows[0]) {
      const token = rand(32);
      await pool.query(
        `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at) VALUES ($1,$2, now() + interval '1 hour')`,
        [rows[0].id, sha256(token)],
      );
      // Email delivery is not configured in this deployment; the token is logged for the operator.
      console.log('[password-reset] token issued for user', rows[0].id, 'token:', token);
    }
    return reply.code(202).send({ message: 'If that email exists, a reset link has been sent.' });
  });

  app.post('/api/v1/auth/password/reset', async (req, reply) => {
    const b = (req.body ?? {}) as any;
    const token = String(b.token ?? '');
    const newPassword = String(b.newPassword ?? '');
    if (newPassword.length < 8) throw err(400, 'VALIDATION_ERROR', 'Password must be at least 8 characters');
    const { rows } = await pool.query(
      `SELECT id, user_id FROM password_reset_tokens WHERE token_hash=$1 AND used_at IS NULL AND expires_at > now()`,
      [sha256(token)],
    );
    if (!rows[0]) throw err(400, 'VALIDATION_ERROR', 'Reset token is invalid or expired');
    await pool.query('UPDATE users SET password_hash=$1, updated_at=now() WHERE id=$2', [hashPassword(newPassword), rows[0].user_id]);
    await pool.query('UPDATE password_reset_tokens SET used_at=now() WHERE id=$1', [rows[0].id]);
    await pool.query('UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [rows[0].user_id]);
    return reply.code(204).send();
  });

  app.delete('/api/v1/auth/me', async (req, reply) => {
    const s = await loadSession(req);
    await pool.query('UPDATE sessions SET revoked_at=now() WHERE user_id=$1', [s.userId]);
    await pool.query('UPDATE tasks SET deleted_at=now() WHERE user_id=$1 AND deleted_at IS NULL', [s.userId]);
    await pool.query('UPDATE projects SET deleted_at=now() WHERE user_id=$1 AND deleted_at IS NULL', [s.userId]);
    await pool.query('UPDATE clients SET deleted_at=now() WHERE user_id=$1 AND deleted_at IS NULL', [s.userId]);
    await pool.query('UPDATE users SET deleted_at=now() WHERE id=$1', [s.userId]);
    setCookie(reply, SESSION_COOKIE, '', { httpOnly: true, maxAge: 0 });
    return reply.code(204).send();
  });

  // ---------- clients ----------
  app.get('/api/v1/clients', async (req) => {
    const s = await loadSession(req);
    const q = req.query as any;
    const limit = Math.min(Number(q.limit) || 50, 100);
    const offset = q.cursor ? Number(Buffer.from(String(q.cursor), 'base64url').toString()) || 0 : 0;
    const where = ['user_id=$1', 'deleted_at IS NULL'];
    const vals: any[] = [s.userId];
    if (q.status) { vals.push(String(q.status)); where.push(`status=$${vals.length}`); }
    if (q.q) { vals.push(`%${String(q.q)}%`); where.push(`(name ILIKE $${vals.length} OR company ILIKE $${vals.length})`); }
    vals.push(limit + 1, offset);
    const { rows } = await pool.query(
      `SELECT c.*, (SELECT count(*)::int FROM projects p WHERE p.client_id=c.id AND p.deleted_at IS NULL) AS active_project_count
         FROM clients c WHERE ${where.join(' AND ')} ORDER BY lower(name), id LIMIT $${vals.length - 1} OFFSET $${vals.length}`,
      vals,
    );
    const hasMore = rows.length > limit;
    const data = hasMore ? rows.slice(0, limit) : rows;
    return { data, nextCursor: hasMore ? Buffer.from(String(offset + limit)).toString('base64url') : null };
  });

  app.post('/api/v1/clients', async (req, reply) =>
    idempotent(req, reply, 'POST /clients', async () => {
      const s = await loadSession(req);
      const b = (req.body ?? {}) as any;
      const name = String(b.name ?? '').trim();
      if (!name) throw err(400, 'VALIDATION_ERROR', 'name is required', [{ field: 'name', message: 'is required' }]);
      try {
        const { rows } = await pool.query(
          `INSERT INTO clients (user_id, name, company, email, phone, notes) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
          [s.userId, name, b.company ?? null, b.email ?? null, b.phone ?? null, b.notes ?? null],
        );
        return { status: 201, body: rows[0] };
      } catch (e: any) {
        if (e.code === '23505') throw err(409, 'DUPLICATE_CLIENT_NAME', 'A client with this name already exists');
        throw e;
      }
    }),
  );

  app.get('/api/v1/clients/:id', async (req) => {
    const s = await loadSession(req);
    const id = assertUuid((req.params as any).id);
    const { rows } = await pool.query(
      `SELECT c.*, (SELECT count(*)::int FROM projects p WHERE p.client_id=c.id AND p.deleted_at IS NULL) AS active_project_count
         FROM clients c WHERE c.id=$1 AND c.user_id=$2 AND c.deleted_at IS NULL`,
      [id, s.userId],
    );
    if (!rows[0]) throw err(404, 'NOT_FOUND', 'Client not found');
    return rows[0];
  });

  app.patch('/api/v1/clients/:id', async (req) => {
    const s = await loadSession(req);
    const id = assertUuid((req.params as any).id);
    const b = (req.body ?? {}) as any;
    const fields = ['name', 'company', 'email', 'phone', 'notes'];
    const sets: string[] = []; const vals: any[] = [];
    for (const f of fields) if (b[f] !== undefined) { vals.push(b[f]); sets.push(`${f}=$${vals.length}`); }
    if (!sets.length) throw err(400, 'VALIDATION_ERROR', 'No writable fields provided');
    vals.push(id, s.userId);
    try {
      const { rows } = await pool.query(
        `UPDATE clients SET ${sets.join(', ')}, updated_at=now() WHERE id=$${vals.length - 1} AND user_id=$${vals.length} AND deleted_at IS NULL RETURNING *`, vals);
      if (!rows[0]) throw err(404, 'NOT_FOUND', 'Client not found');
      return rows[0];
    } catch (e: any) {
      if (e.code === '23505') throw err(409, 'DUPLICATE_CLIENT_NAME', 'A client with this name already exists');
      throw e;
    }
  });

  for (const [action, status] of [['archive', 'archived'], ['restore', 'active']] as const) {
    app.post(`/api/v1/clients/:id/${action}`, async (req) => {
      const s = await loadSession(req);
      const id = assertUuid((req.params as any).id);
      const { rows } = await pool.query(
        `UPDATE clients SET status=$1, updated_at=now() WHERE id=$2 AND user_id=$3 AND deleted_at IS NULL RETURNING *`,
        [status, id, s.userId],
      );
      if (!rows[0]) throw err(404, 'NOT_FOUND', 'Client not found');
      return rows[0];
    });
  }

  app.delete('/api/v1/clients/:id', async (req, reply) => {
    const s = await loadSession(req);
    const id = assertUuid((req.params as any).id);
    const { rows } = await pool.query('SELECT 1 FROM clients WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL', [id, s.userId]);
    if (!rows[0]) throw err(404, 'NOT_FOUND', 'Client not found');
    const proj = await pool.query('SELECT 1 FROM projects WHERE client_id=$1 AND deleted_at IS NULL LIMIT 1', [id]);
    if (proj.rows[0]) throw err(409, 'CONFLICT', 'Client has projects; archive it or delete its projects first');
    await pool.query('UPDATE clients SET deleted_at=now() WHERE id=$1', [id]);
    return reply.code(204).send();
  });

  // ---------- projects ----------
  app.get('/api/v1/projects', async (req) => {
    const s = await loadSession(req);
    const q = req.query as any;
    const limit = Math.min(Number(q.limit) || 50, 100);
    const offset = q.cursor ? Number(Buffer.from(String(q.cursor), 'base64url').toString()) || 0 : 0;
    const where = ['p.user_id=$1', 'p.deleted_at IS NULL'];
    const vals: any[] = [s.userId];
    if (q.status) { vals.push(String(q.status)); where.push(`p.status=$${vals.length}`); }
    if (q.clientId) { vals.push(assertUuid(q.clientId, 'clientId')); where.push(`p.client_id=$${vals.length}`); }
    if (q.dueBefore) { vals.push(String(q.dueBefore)); where.push(`p.due_date <= $${vals.length}`); }
    if (q.q) { vals.push(`%${String(q.q)}%`); where.push(`p.name ILIKE $${vals.length}`); }
    const sortMap: Record<string, string> = { due_date: 'p.due_date NULLS LAST', created_at: 'p.created_at', name: 'lower(p.name)' };
    const sort = sortMap[String(q.sort)] ?? 'p.created_at';
    const order = String(q.order) === 'asc' ? 'ASC' : 'DESC';
    vals.push(limit + 1, offset);
    const { rows } = await pool.query(
      `SELECT p.*, c.name AS client_name FROM projects p JOIN clients c ON c.id=p.client_id
        WHERE ${where.join(' AND ')} ORDER BY ${sort} ${order}, p.id LIMIT $${vals.length - 1} OFFSET $${vals.length}`, vals);
    const hasMore = rows.length > limit;
    return { data: hasMore ? rows.slice(0, limit) : rows, nextCursor: hasMore ? Buffer.from(String(offset + limit)).toString('base64url') : null, asOf: todayInTz(s.timezone) };
  });

  app.post('/api/v1/projects', async (req, reply) =>
    idempotent(req, reply, 'POST /projects', async () => {
      const s = await loadSession(req);
      const b = (req.body ?? {}) as any;
      const clientId = assertUuid(b.clientId, 'clientId');
      const name = String(b.name ?? '').trim();
      if (!name) throw err(400, 'VALIDATION_ERROR', 'name is required');
      const c = await pool.query('SELECT 1 FROM clients WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL', [clientId, s.userId]);
      if (!c.rows[0]) throw err(404, 'NOT_FOUND', 'Client not found');
      if (b.startDate && b.dueDate && String(b.dueDate) < String(b.startDate)) throw err(400, 'VALIDATION_ERROR', 'dueDate must be on or after startDate');
      const { rows } = await pool.query(
        `INSERT INTO projects (user_id, client_id, name, description, start_date, due_date, budget_note)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [s.userId, clientId, name, b.description ?? null, b.startDate ?? null, b.dueDate ?? null, b.budgetNote ?? null],
      );
      return { status: 201, body: rows[0] };
    }),
  );

  app.get('/api/v1/projects/:id', async (req) => {
    const s = await loadSession(req);
    const id = assertUuid((req.params as any).id);
    const { rows } = await pool.query(
      `SELECT p.*, c.name AS client_name FROM projects p JOIN clients c ON c.id=p.client_id
        WHERE p.id=$1 AND p.user_id=$2 AND p.deleted_at IS NULL`, [id, s.userId]);
    if (!rows[0]) throw err(404, 'NOT_FOUND', 'Project not found');
    const counts = await pool.query(
      `SELECT status, count(*)::int AS n FROM tasks WHERE project_id=$1 AND deleted_at IS NULL GROUP BY status`, [id]);
    const taskCounts: Record<string, number> = { todo: 0, in_progress: 0, blocked: 0, done: 0 };
    for (const r of counts.rows) taskCounts[r.status] = r.n;
    const asOf = todayInTz(s.timezone);
    const overdue = await pool.query(
      `SELECT count(*)::int AS n FROM tasks WHERE project_id=$1 AND deleted_at IS NULL AND status<>'done' AND due_date < $2`, [id, asOf]);
    return { ...rows[0], taskCounts, overdueTaskCount: overdue.rows[0].n, asOf };
  });

  app.patch('/api/v1/projects/:id', async (req) => {
    const s = await loadSession(req);
    const id = assertUuid((req.params as any).id);
    const b = (req.body ?? {}) as any;
    const ifMatch = req.headers['if-match'];
    if (!ifMatch) throw err(400, 'VALIDATION_ERROR', 'If-Match header is required');
    const version = Number(String(ifMatch).replace(/"/g, ''));
    const map: Record<string, string> = { name: 'name', description: 'description', startDate: 'start_date', dueDate: 'due_date', budgetNote: 'budget_note' };
    const sets: string[] = []; const vals: any[] = [];
    for (const [k, col] of Object.entries(map)) if (b[k] !== undefined) { vals.push(b[k]); sets.push(`${col}=$${vals.length}`); }
    if (!sets.length) throw err(400, 'VALIDATION_ERROR', 'No writable fields provided');
    vals.push(id, s.userId, version);
    const { rows } = await pool.query(
      `UPDATE projects SET ${sets.join(', ')}, version=version+1, updated_at=now()
        WHERE id=$${vals.length - 2} AND user_id=$${vals.length - 1} AND version=$${vals.length} AND deleted_at IS NULL RETURNING *`, vals);
    if (!rows[0]) {
      const exists = await pool.query('SELECT 1 FROM projects WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL', [id, s.userId]);
      if (!exists.rows[0]) throw err(404, 'NOT_FOUND', 'Project not found');
      throw err(409, 'CONFLICT', 'Project was modified by another request');
    }
    return rows[0];
  });

  app.post('/api/v1/projects/:id/status', async (req) => {
    const s = await loadSession(req);
    const id = assertUuid((req.params as any).id);
    const b = (req.body ?? {}) as any;
    const ifMatch = req.headers['if-match'];
    if (!ifMatch) throw err(400, 'VALIDATION_ERROR', 'If-Match header is required');
    const version = Number(String(ifMatch).replace(/"/g, ''));
    const target = String(b.status ?? '');
    const cur = await pool.query('SELECT status FROM projects WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL', [id, s.userId]);
    if (!cur.rows[0]) throw err(404, 'NOT_FOUND', 'Project not found');
    const from = cur.rows[0].status;
    if (!PROJECT_TRANSITIONS[from]?.includes(target)) throw err(422, 'INVALID_TRANSITION', `Cannot move a project from ${from} to ${target}`);
    if (target === 'completed' && !b.force) {
      const open = await pool.query(`SELECT count(*)::int AS n FROM tasks WHERE project_id=$1 AND deleted_at IS NULL AND status<>'done'`, [id]);
      if (open.rows[0].n > 0) throw err(422, 'PROJECT_HAS_OPEN_TASKS', 'Project has open tasks', { openTasks: open.rows[0].n });
    }
    const { rows } = await pool.query(
      `UPDATE projects SET status=$1, completed_at = CASE WHEN $1='completed' THEN now() ELSE NULL END,
              version=version+1, updated_at=now()
        WHERE id=$2 AND user_id=$3 AND version=$4 AND deleted_at IS NULL RETURNING *`,
      [target, id, s.userId, version]);
    if (!rows[0]) throw err(409, 'CONFLICT', 'Project was modified by another request');
    return rows[0];
  });

  app.delete('/api/v1/projects/:id', async (req, reply) => {
    const s = await loadSession(req);
    const id = assertUuid((req.params as any).id);
    const { rows } = await pool.query('SELECT 1 FROM projects WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL', [id, s.userId]);
    if (!rows[0]) throw err(404, 'NOT_FOUND', 'Project not found');
    await pool.query('UPDATE tasks SET deleted_at=now() WHERE project_id=$1 AND deleted_at IS NULL', [id]);
    await pool.query('UPDATE projects SET deleted_at=now() WHERE id=$1', [id]);
    return reply.code(204).send();
  });

  // ---------- tasks ----------
  app.get('/api/v1/projects/:projectId/tasks', async (req) => {
    const s = await loadSession(req);
    const projectId = assertUuid((req.params as any).projectId, 'projectId');
    const p = await pool.query('SELECT 1 FROM projects WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL', [projectId, s.userId]);
    if (!p.rows[0]) throw err(404, 'NOT_FOUND', 'Project not found');
    const q = req.query as any;
    const where = ['project_id=$1', 'user_id=$2', 'deleted_at IS NULL'];
    const vals: any[] = [projectId, s.userId];
    if (q.status) { vals.push(String(q.status)); where.push(`status=$${vals.length}`); }
    if (q.priority) { vals.push(String(q.priority)); where.push(`priority=$${vals.length}`); }
    if (q.dueBefore) { vals.push(String(q.dueBefore)); where.push(`due_date <= $${vals.length}`); }
    const sortMap: Record<string, string> = { position: 'position', due_date: 'due_date NULLS LAST', created_at: 'created_at' };
    const sort = sortMap[String(q.sort)] ?? 'position';
    const { rows } = await pool.query(`SELECT * FROM tasks WHERE ${where.join(' AND ')} ORDER BY ${sort}, id`, vals);
    return { data: rows, asOf: todayInTz(s.timezone) };
  });

  app.post('/api/v1/projects/:projectId/tasks', async (req, reply) =>
    idempotent(req, reply, 'POST /projects/:projectId/tasks', async () => {
      const s = await loadSession(req);
      const projectId = assertUuid((req.params as any).projectId, 'projectId');
      const b = (req.body ?? {}) as any;
      const title = String(b.title ?? '').trim();
      if (!title) throw err(400, 'VALIDATION_ERROR', 'title is required');
      const p = await pool.query('SELECT status FROM projects WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL', [projectId, s.userId]);
      if (!p.rows[0]) throw err(404, 'NOT_FOUND', 'Project not found');
      if (['completed', 'cancelled'].includes(p.rows[0].status)) throw err(422, 'INVALID_TRANSITION', 'Cannot add tasks to a completed or cancelled project');
      const status = b.status ?? 'todo';
      if (!TASK_STATUSES.includes(status)) throw err(400, 'VALIDATION_ERROR', 'Invalid status');
      const priority = b.priority ?? 'medium';
      if (!PRIORITIES.includes(priority)) throw err(400, 'VALIDATION_ERROR', 'Invalid priority');
      const pos = await pool.query('SELECT COALESCE(max(position), -1) + 1 AS next FROM tasks WHERE project_id=$1 AND deleted_at IS NULL', [projectId]);
      const { rows } = await pool.query(
        `INSERT INTO tasks (user_id, project_id, title, description, status, priority, due_date, position, completed_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8, CASE WHEN $5='done' THEN now() ELSE NULL END) RETURNING *`,
        [s.userId, projectId, title, b.description ?? null, status, priority, b.dueDate ?? null, pos.rows[0].next],
      );
      return { status: 201, body: rows[0] };
    }),
  );

  app.get('/api/v1/tasks', async (req) => {
    const s = await loadSession(req);
    const q = req.query as any;
    const limit = Math.min(Number(q.limit) || 100, 200);
    const offset = q.cursor ? Number(Buffer.from(String(q.cursor), 'base64url').toString()) || 0 : 0;
    const asOf = todayInTz(s.timezone);
    const where = ['t.user_id=$1', 't.deleted_at IS NULL'];
    const vals: any[] = [s.userId];
    if (q.status) { vals.push(String(q.status)); where.push(`t.status=$${vals.length}`); }
    if (q.priority) { vals.push(String(q.priority)); where.push(`t.priority=$${vals.length}`); }
    if (q.projectId) { vals.push(assertUuid(q.projectId, 'projectId')); where.push(`t.project_id=$${vals.length}`); }
    if (q.dueBefore) { vals.push(String(q.dueBefore)); where.push(`t.due_date <= $${vals.length}`); }
    if (String(q.overdue) === 'true') { vals.push(asOf); where.push(`t.status<>'done' AND t.due_date < $${vals.length}`); }
    vals.push(limit + 1, offset);
    const { rows } = await pool.query(
      `SELECT t.*, p.name AS project_name FROM tasks t JOIN projects p ON p.id=t.project_id
        WHERE ${where.join(' AND ')} ORDER BY t.due_date NULLS LAST, t.id LIMIT $${vals.length - 1} OFFSET $${vals.length}`, vals);
    const hasMore = rows.length > limit;
    return { data: hasMore ? rows.slice(0, limit) : rows, nextCursor: hasMore ? Buffer.from(String(offset + limit)).toString('base64url') : null, asOf };
  });

  app.get('/api/v1/tasks/:id', async (req) => {
    const s = await loadSession(req);
    const id = assertUuid((req.params as any).id);
    const { rows } = await pool.query(
      `SELECT t.*, p.name AS project_name FROM tasks t JOIN projects p ON p.id=t.project_id
        WHERE t.id=$1 AND t.user_id=$2 AND t.deleted_at IS NULL`, [id, s.userId]);
    if (!rows[0]) throw err(404, 'NOT_FOUND', 'Task not found');
    return rows[0];
  });

  app.patch('/api/v1/tasks/:id', async (req) => {
    const s = await loadSession(req);
    const id = assertUuid((req.params as any).id);
    const b = (req.body ?? {}) as any;
    const ifMatch = req.headers['if-match'];
    if (!ifMatch) throw err(400, 'VALIDATION_ERROR', 'If-Match header is required');
    const version = Number(String(ifMatch).replace(/"/g, ''));
    const map: Record<string, string> = { title: 'title', description: 'description', priority: 'priority', dueDate: 'due_date' };
    const sets: string[] = []; const vals: any[] = [];
    for (const [k, col] of Object.entries(map)) if (b[k] !== undefined) { vals.push(b[k]); sets.push(`${col}=$${vals.length}`); }
    if (!sets.length) throw err(400, 'VALIDATION_ERROR', 'No writable fields provided');
    vals.push(id, s.userId, version);
    const { rows } = await pool.query(
      `UPDATE tasks SET ${sets.join(', ')}, version=version+1, updated_at=now()
        WHERE id=$${vals.length - 2} AND user_id=$${vals.length - 1} AND version=$${vals.length} AND deleted_at IS NULL RETURNING *`, vals);
    if (!rows[0]) {
      const exists = await pool.query('SELECT 1 FROM tasks WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL', [id, s.userId]);
      if (!exists.rows[0]) throw err(404, 'NOT_FOUND', 'Task not found');
      throw err(409, 'CONFLICT', 'Task was modified by another request');
    }
    return rows[0];
  });

  app.post('/api/v1/tasks/:id/status', async (req) => {
    const s = await loadSession(req);
    const id = assertUuid((req.params as any).id);
    const b = (req.body ?? {}) as any;
    const ifMatch = req.headers['if-match'];
    if (!ifMatch) throw err(400, 'VALIDATION_ERROR', 'If-Match header is required');
    const version = Number(String(ifMatch).replace(/"/g, ''));
    const target = String(b.status ?? '');
    if (!TASK_STATUSES.includes(target)) throw err(400, 'VALIDATION_ERROR', 'Invalid status');
    const { rows } = await pool.query(
      `UPDATE tasks SET status=$1, completed_at = CASE WHEN $1='done' THEN now() ELSE NULL END,
              version=version+1, updated_at=now()
        WHERE id=$2 AND user_id=$3 AND version=$4 AND deleted_at IS NULL RETURNING *`,
      [target, id, s.userId, version]);
    if (!rows[0]) {
      const exists = await pool.query('SELECT 1 FROM tasks WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL', [id, s.userId]);
      if (!exists.rows[0]) throw err(404, 'NOT_FOUND', 'Task not found');
      throw err(409, 'CONFLICT', 'Task was modified by another request');
    }
    return rows[0];
  });

  app.post('/api/v1/projects/:projectId/tasks/reorder', async (req) => {
    const s = await loadSession(req);
    const projectId = assertUuid((req.params as any).projectId, 'projectId');
    const b = (req.body ?? {}) as any;
    const ids: string[] = Array.isArray(b.orderedIds) ? b.orderedIds : [];
    if (!ids.length) throw err(400, 'VALIDATION_ERROR', 'orderedIds is required');
    const p = await pool.query('SELECT 1 FROM projects WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL', [projectId, s.userId]);
    if (!p.rows[0]) throw err(404, 'NOT_FOUND', 'Project not found');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (let i = 0; i < ids.length; i++) {
        await client.query('UPDATE tasks SET position=$1, updated_at=now() WHERE id=$2 AND project_id=$3 AND user_id=$4 AND deleted_at IS NULL', [i, ids[i], projectId, s.userId]);
      }
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
    const { rows } = await pool.query('SELECT * FROM tasks WHERE project_id=$1 AND user_id=$2 AND deleted_at IS NULL ORDER BY position, id', [projectId, s.userId]);
    return { data: rows };
  });

  app.delete('/api/v1/tasks/:id', async (req, reply) => {
    const s = await loadSession(req);
    const id = assertUuid((req.params as any).id);
    const { rows } = await pool.query('SELECT 1 FROM tasks WHERE id=$1 AND user_id=$2 AND deleted_at IS NULL', [id, s.userId]);
    if (!rows[0]) throw err(404, 'NOT_FOUND', 'Task not found');
    await pool.query('UPDATE tasks SET deleted_at=now() WHERE id=$1', [id]);
    return reply.code(204).send();
  });

  // ---------- dashboard ----------
  app.get('/api/v1/dashboard/summary', async (req) => {
    const s = await loadSession(req);
    const asOf = todayInTz(s.timezone);
    const weekEnd = new Date(new Date(asOf + 'T00:00:00Z').getTime() + 7 * 86400_000).toISOString().slice(0, 10);
    const monthStart = asOf.slice(0, 8) + '01';

    const proj = await pool.query(
      `SELECT
         count(*) FILTER (WHERE status='active')::int AS active_projects,
         count(*) FILTER (WHERE status IN ('active','on_hold') AND due_date BETWEEN $2 AND $3)::int AS projects_due_this_week,
         count(*) FILTER (WHERE status IN ('active','on_hold') AND due_date < $2)::int AS overdue_projects
       FROM projects WHERE user_id=$1 AND deleted_at IS NULL`, [s.userId, asOf, weekEnd]);

    const task = await pool.query(
      `SELECT
         count(*) FILTER (WHERE status<>'done')::int AS open_tasks,
         count(*) FILTER (WHERE status<>'done' AND due_date = $2)::int AS tasks_due_today,
         count(*) FILTER (WHERE status<>'done' AND due_date BETWEEN $2 AND $3)::int AS tasks_due_this_week,
         count(*) FILTER (WHERE status<>'done' AND due_date < $2)::int AS overdue_tasks,
         count(*) FILTER (WHERE status='done' AND completed_at >= $4::date)::int AS completed_this_month
       FROM tasks WHERE user_id=$1 AND deleted_at IS NULL`, [s.userId, asOf, weekEnd, monthStart]);

    const upcoming = await pool.query(
      `SELECT * FROM (
         SELECT 'project' AS type, p.id, p.name AS title, p.due_date AS due_date, p.status, c.name AS project_name
           FROM projects p JOIN clients c ON c.id=p.client_id
          WHERE p.user_id=$1 AND p.deleted_at IS NULL AND p.status IN ('active','on_hold') AND p.due_date IS NOT NULL
         UNION ALL
         SELECT 'task' AS type, t.id, t.title, t.due_date, t.status, p.name AS project_name
           FROM tasks t JOIN projects p ON p.id=t.project_id
          WHERE t.user_id=$1 AND t.deleted_at IS NULL AND t.status<>'done' AND t.due_date IS NOT NULL
       ) u ORDER BY u.due_date ASC, u.id LIMIT 10`, [s.userId]);

    return {
      asOf,
      timezone: s.timezone,
      activeProjects: proj.rows[0].active_projects,
      projectsDueThisWeek: proj.rows[0].projects_due_this_week,
      overdueProjects: proj.rows[0].overdue_projects,
      openTasks: task.rows[0].open_tasks,
      tasksDueToday: task.rows[0].tasks_due_today,
      tasksDueThisWeek: task.rows[0].tasks_due_this_week,
      overdueTasks: task.rows[0].overdue_tasks,
      completedThisMonth: task.rows[0].completed_this_month,
      upcoming: upcoming.rows,
    };
  });

  return app;
}
