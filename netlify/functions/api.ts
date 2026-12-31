import serverless from 'serverless-http';
import { buildApp } from '../../api/src/app.js';

// One Fastify instance per warm lambda.
const app = buildApp();
let ready: Promise<void> | null = null;

const sls = serverless(app as any, {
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

export const handler = async (event: any, context: any) => {
  if (!ready) ready = app.ready();
  await ready;
  return sls(event, context);
};
