/**
 * 오늘의 올팍핏 (Today's Olpark Fit) — Lightweight Zero-Dependency Node.js Server
 * 한국체육산업개발(주) 공공데이터 12개 기능군(15개 포털 PK) 연계 프로토타입 서버 (서약서 제6조 원천소스 이관 대응)
 *
 * Features:
 *  - Zero external npm dependencies (Node.js built-ins only)
 *  - Static asset server with strict path-traversal guard & UTF-8 MIME headers
 *  - /api/health       : Service health, uptime, dataset readiness (7/7)
 *  - /api/datasets     : Real-time inventory & exact record counts from public/data/*.json
 *  - /api/live-proxy   : Allowlisted KCISA/data.go.kr Open API proxy with 24h cache & domain-separated snapshot fallback
 */

'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');
const {
  START_TIME,
  CACHE_TTL_MS,
  proxyCache,
  DATA_FILES,
  LIVE_API_ALLOWLIST,
  readJsonSafe,
  countDatasetRecords,
  buildSnapshotFallback,
  fetchHttpsJson,
} = require('../lib/api-utils');

const APP_ROOT = path.resolve(__dirname, '..');
const PUBLIC_DIR = path.join(APP_ROOT, 'public');
const DATA_DIR = path.join(PUBLIC_DIR, 'data');

// Minimal .env loader (no external dependencies)
function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  try {
    const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (key && !(key in process.env)) {
        process.env[key] = val;
      }
    }
  } catch (err) {
    console.warn('[env] Failed to parse .env:', err.message);
  }
}

loadEnvFile(path.join(APP_ROOT, '.env'));

const PORT = parseInt(process.env.PORT || '4173', 10);
const HOST = process.env.HOST || '127.0.0.1';
const DATA_GO_KR_API_KEY = process.env.DATA_GO_KR_API_KEY || '';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function sendJson(req, res, statusCode, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  if (req && req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(body);
}

function getLocalDataInventory() {
  return DATA_FILES.map((name) => {
    const fp = path.join(DATA_DIR, name);
    if (!fs.existsSync(fp)) {
      return { file: name, ready: false, bytes: 0, records: 0 };
    }
    const stat = fs.statSync(fp);
    const parsed = readJsonSafe(fp);
    return {
      file: name,
      ready: Boolean(parsed && !parsed._error),
      bytes: stat.size,
      records: countDatasetRecords(name, parsed),
      mtime: stat.mtime.toISOString(),
    };
  });
}

async function handleApiRequest(req, res, parsedUrl) {
  const pathname = parsedUrl.pathname;

  if (pathname === '/api/health') {
    const inventory = getLocalDataInventory();
    const readyCount = inventory.filter((f) => f.ready).length;
    return sendJson(req, res, 200, {
      status: 'ok',
      service: "오늘의 올팍핏 (Today's Olpark Fit)",
      organization: '한국체육산업개발(주) 공공데이터 활용 프로토타입',
      version: '1.1.0',
      runtime: 'local-node',
      uptime_seconds: Math.round((Date.now() - START_TIME) / 1000),
      live_api_key_configured: Boolean(DATA_GO_KR_API_KEY),
      datasets_ready: `${readyCount}/${DATA_FILES.length}`,
      cache_policy: '24h daily-batch cache (06:00 KST)',
      timestamp: new Date().toISOString(),
    });
  }

  if (pathname === '/api/datasets') {
    const inventory = getLocalDataInventory();
    const audit = readJsonSafe(path.join(DATA_DIR, 'schema_audit.json'));
    return sendJson(req, res, 200, {
      portal_total_official: 57,
      portal_total_verified_2026_11: 58,
      integrated_ksponco_datasets: 12,
      integrated_ksponco_pks: 15,
      integrated_external_apis: 3,
      files: inventory,
      schema_audit_loaded: Boolean(audit && !audit._error),
      schema_audit: audit,
    });
  }

  if (pathname === '/api/live-proxy') {
    const pk = String(parsedUrl.searchParams.get('pk') || '').trim();
    if (!pk) {
      return sendJson(req, res, 400, {
        error: 'Missing required query parameter: pk',
        allowed_pks: Object.keys(LIVE_API_ALLOWLIST),
        example: '/api/live-proxy?pk=15056513',
      });
    }

    const meta = LIVE_API_ALLOWLIST[pk];
    if (!meta) {
      return sendJson(req, res, 400, {
        error: 'Unsupported or non-allowlisted dataset PK',
        allowed_pks: Object.keys(LIVE_API_ALLOWLIST),
      });
    }

    const cached = proxyCache.get(pk);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      return sendJson(req, res, 200, { ...cached.payload, cache_hit: true });
    }

    if (DATA_GO_KR_API_KEY) {
      try {
        const liveUrl = `${meta.endpoint}?serviceKey=${encodeURIComponent(DATA_GO_KR_API_KEY)}&pageNo=1&numOfRows=10&resultType=json`;
        const upstream = await fetchHttpsJson(liveUrl);
        const payload = {
          mode: 'live-api',
          pk,
          dataset_name: meta.name,
          endpoint: meta.endpoint,
          fetched_at: new Date().toISOString(),
          cache_hit: false,
          upstream_status: upstream.status,
          payload: upstream.data || upstream.raw,
        };
        proxyCache.set(pk, { ts: Date.now(), payload });
        return sendJson(req, res, 200, payload);
      } catch (err) {
        console.warn(`[live-proxy] PK ${pk} live fetch fallback:`, err.message);
      }
    }

    const payload = buildSnapshotFallback(pk, meta, DATA_DIR);
    proxyCache.set(pk, { ts: Date.now(), payload });
    return sendJson(req, res, 200, payload);
  }

  return sendJson(req, res, 404, { error: 'API route not found', path: pathname });
}

function serveStaticFile(req, res, parsedUrl) {
  let relPath = decodeURIComponent(parsedUrl.pathname);
  if (relPath === '/' || relPath === '') {
    relPath = '/index.html';
  }

  const normalized = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, '');
  const baseName = path.basename(normalized);
  if (baseName.startsWith('.env') || normalized.includes('..')) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('403 Forbidden');
    return;
  }

  const absPath = path.join(PUBLIC_DIR, normalized);
  if (!absPath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('403 Forbidden');
    return;
  }

  fs.stat(absPath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`404 Not Found: ${relPath}`);
      return;
    }

    const ext = path.extname(absPath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': ext === '.json' ? 'no-cache' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    });

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(absPath);
    stream.on('error', () => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      }
      res.end('500 Internal Server Error');
    });
    stream.pipe(res);
  });
}

const server = http.createServer((req, res) => {
  const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendJson(req, res, 405, { error: 'Method Not Allowed' });
  }

  if (parsedUrl.pathname.startsWith('/api/')) {
    handleApiRequest(req, res, parsedUrl).catch((err) => {
      console.error('[api] Error:', err);
      sendJson(req, res, 500, { error: 'Internal Server Error' });
    });
    return;
  }

  serveStaticFile(req, res, parsedUrl);
});

server.listen(PORT, HOST, () => {
  console.log(`[오늘의 올팍핏] Server running at http://${HOST}:${PORT}`);
  console.log(`[오늘의 올팍핏] Live data.go.kr proxy: ${DATA_GO_KR_API_KEY ? 'ENABLED' : 'SNAPSHOT FALLBACK'}`);
});

process.on('SIGINT', () => {
  server.close(() => process.exit(0));
});
process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
});
