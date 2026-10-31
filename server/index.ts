import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { buildApp } from './app';
import { createPool, migrate } from './db';

const root = join(import.meta.dirname, '..');
if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set (see .env.example)');
  process.exit(1);
}

const db = createPool(url);
const applied = await migrate(db);
if (applied.length) console.log(`Applied migrations: ${applied.join(', ')}`);

const app = await buildApp({
  db,
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  sessionDays: Number(process.env.SESSION_DAYS ?? 90),
  logger: true,
  smsPollSeconds: Number(process.env.SMSGW_POLL_SECONDS ?? 0),
  reminders: true,
});

const prod = process.env.NODE_ENV === 'production';

// In production the API also serves the built frontend (npm run build → dist/).
const dist = join(root, 'dist');
if (prod && existsSync(dist)) {
  const { default: fastifyStatic } = await import('@fastify/static');
  await app.register(fastifyStatic, { root: dist });
  app.setNotFoundHandler((req, reply) => (req.url.startsWith('/api/') ? reply.code(404).send({ error: 'Not found' }) : reply.sendFile('index.html')));
}

// API_PORT in development (PORT is often already taken by the frontend's tooling); in production
// the API also serves the frontend, so the platform's PORT is honoured.
const port = Number(process.env.API_PORT ?? (prod ? process.env.PORT : undefined) ?? 3001);
// Only reachable from this machine in development; set HOST=0.0.0.0 to expose it.
await app.listen({ port, host: process.env.HOST ?? (prod ? '0.0.0.0' : '127.0.0.1') });

for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, async () => {
    await app.close();
    await db.end();
    process.exit(0);
  });
