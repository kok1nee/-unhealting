import { createServer, type Server } from 'node:http';
import type { Client } from 'discord.js';
import { prisma } from './db.js';
import { serveDashboard } from './services/dashboard.js';
import { serveBoosterWeb } from './services/booster-web.js';
import { log } from './utils/logger.js';

/** GET /health -> 200 only when Discord gateway is ready AND the database answers. */
export function startHealth(client: Client, port: number): Server {
  const server = createServer(async (req, res) => {
    if(req.url==='/booster-web'||req.url?.startsWith('/booster-web/')||req.url?.startsWith('/booster-web?')){await serveBoosterWeb(client,req,res);return;}
    if (req.url === '/dashboard' || req.url?.startsWith('/dashboard/') || req.url?.startsWith('/dashboard?')) {
      try { await serveDashboard(client,req,res); }
      catch { log.warn('dashboard request failed'); if(!res.headersSent){res.writeHead(500,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});res.end('Dashboard request failed.');}else res.destroy(); }
      return;
    }
    if (req.url !== '/health' && req.url !== '/') { res.writeHead(404).end(); return; }
    const discord = client.isReady();
    let db = false;
    try { await prisma.$queryRaw`SELECT 1`; db = true; } catch { /* reported below */ }
    res.writeHead(discord && db ? 200 : 503, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: discord && db ? 'ok' : 'degraded', discord, db, uptimeSec: Math.floor(process.uptime()) }));
  });
  server.listen(port, '0.0.0.0');
  return server;
}
