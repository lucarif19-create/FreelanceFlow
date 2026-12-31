import serverless from 'serverless-http';

// pg >= 8.23 treats sslmode=require as verify-full, which rejects the managed
// Postgres certificate chain (Supabase / Neon) with SELF_SIGNED_CERT_IN_CHAIN.
// uselibpqcompat=true restores libpq semantics: TLS is still required, but the
// server certificate is not verified against a CA. api/src/app.ts then applies
// its own { rejectUnauthorized: false } on top.
if (process.env.DATABASE_URL && !process.env.DATABASE_URL.includes('uselibpqcompat')) {
  const sep = process.env.DATABASE_URL.includes('?') ? '&' : '?';
  process.env.DATABASE_URL = `${process.env.DATABASE_URL}${sep}uselibpqcompat=true`;
}

let sls: any = null;

async function getHandler() {
  if (sls) return sls;
  // Imported lazily so the env fix above runs before app.ts creates its pool.
  const { buildApp } = await import('../../api/src/app.js');
  const app = buildApp();
  await app.ready();
  sls = serverless(app as any, {
    // Netlify may hand us the rewritten path (/.netlify/functions/api/v1/...)
    // or the original one (/api/v1/...). Normalise to /api/... so Fastify's
    // routes match either way.
    request: (req: any) => {
      const raw: string = req.url || '/';
      const marker = '/.netlify/functions/api';
      if (raw.startsWith(marker)) {
        req.url = '/api' + raw.slice(marker.length);
      } else if (!raw.startsWith('/api')) {
        req.url = '/api' + (raw.startsWith('/') ? raw : '/' + raw);
      }
    },
  });
  return sls;
}

export const handler = async (event: any, context: any) => {
  const h = await getHandler();
  return h(event, context);
};
