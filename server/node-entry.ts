import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import fs from 'node:fs';
import path from 'node:path';
import { createApiApp } from './app.js';
import { startChargerHistory } from './services/chargerHistory.js';
import { createFileKv } from './services/fileKv.js';
import { createFileUpdater } from './services/updater.js';

const dataDir = process.env.DATA_DIR?.trim();
const localKv = dataDir ? createFileKv(path.resolve(dataDir)) : undefined;
const updater = dataDir ? createFileUpdater(path.resolve(dataDir)) : undefined;

const app = createApiApp(() => ({
  TOMTOM_API_KEY: process.env.TOMTOM_API_KEY,
  GOOGLE_MAPS_API_KEY: process.env.GOOGLE_MAPS_API_KEY,
  GOOGLE_ROUTES_DAILY_LIMIT: process.env.GOOGLE_ROUTES_DAILY_LIMIT,
  ECONTROL_API_KEY: process.env.ECONTROL_API_KEY,
  ECONTROL_REFERER: process.env.ECONTROL_REFERER,
  OCM_API_KEY: process.env.OCM_API_KEY,
  HA_URL: process.env.HA_URL,
  HA_TOKEN: process.env.HA_TOKEN,
  HA_SOC_ENTITY: process.env.HA_SOC_ENTITY,
  EVCC_URL: process.env.EVCC_URL,
  WEBHOOK_SECRET: process.env.WEBHOOK_SECRET,
  API_TOKEN: process.env.API_TOKEN,
  ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS,
  ALLOW_CLIENT_TELEMETRY_URLS: process.env.ALLOW_CLIENT_TELEMETRY_URLS,
  TELEMETRY_KV: localKv,
  APP_VERSION: process.env.APP_VERSION,
  UPDATER: updater,
}));

// In production (e.g. Synology Portainer Docker container), serve built Vite SPA from ./dist
const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  app.use('/*', serveStatic({ root: './dist' }));
  app.get('*', (c) => {
    const html = fs.readFileSync(path.join(distDir, 'index.html'), 'utf-8');
    return c.html(html);
  });
}

const port = Number(process.env.PORT || 8787);

if (localKv) startChargerHistory(localKv);

console.log(`⚡ Zwischenstrom server listening on http://0.0.0.0:${port}`);

serve({
  fetch: app.fetch,
  port,
  hostname: '0.0.0.0',
});
