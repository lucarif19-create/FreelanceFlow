import serverless from 'serverless-http';

// pg >= 8.23 parses sslmode=require out of the connection string into an empty
// ssl object, which overrides the explicit TLS options in api/src/app.ts and
// makes the driver verify the managed Postgres certificate chain (Supabase /
// Neon), failing with SELF_SIGNED_CERT_IN_CHAIN. Strip sslmode before the app
// builds its pool; app.ts then sets { rejectUnauthorized: false } itself.
if (process.env.DATABASE_URL) {
  try {
    const u = new URL(process.env.DATABASE_URL);
    if (u.searchParams.has('sslmode')) {
      u.searchParams.delete('sslmode');
      process.env.DATABASE_URL = u.toString();
    }
  } catch {
    // not a URL — leave as-is
  }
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
