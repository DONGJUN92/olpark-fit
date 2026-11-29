/**
 * 오늘의 올팍핏 (Today's Olpark Fit) — Lightweight Zero-Dependency Node.js Server
 * 한국체육산업개발(주) 공공데이터 12종 연계 프로토타입 서버 (서약서 제6조 원천소스 이관 대응)
 *
 * Features:
 *  - Zero external npm dependencies (Node.js built-ins only)
 *  - Static asset server with strict path-traversal guard & UTF-8 MIME headers
 *  - /api/health       : Service health, uptime, dataset readiness
 *  - /api/datasets     : Real-time inventory & schema validation metadata from data/*.json
 *  - /api/live-proxy   : Allowlisted data.go.kr Open API proxy with 24h cache & snapshot fallback
 */

'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const { URL } = require('url');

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
const START_TIME = Date.now();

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

// Allowlisted KSPO&CO real-time KCISA Open API endpoints (verified data.go.kr PKs)
const LIVE_API_ALLOWLIST = {
  '15056513': {
    name: '올림픽공원 스포츠센터 정보',
    endpoint: 'https://api.kcisa.kr/openapi/service/rest/meta/KSCless',
  },
  '15059528': {
    name: '올림픽수영장 정보',
    endpoint: 'https://api.kcisa.kr/openapi/service/rest/meta/KSCswno',
  },
  '15059219': {
    name: '일산올림픽스포츠센터 정보',
    endpoint: 'https://api.kcisa.kr/openapi/service/rest/meta/KSCilsa',
  },
  '15059479': {
    name: '분당올림픽스포츠센터 정보',
    endpoint: 'https://api.kcisa.kr/openapi/service/rest/meta/KSCbuno',
  },
  '15057697': {
    name: '올팍축구장 정보',
    endpoint: 'https://api.kcisa.kr/openapi/service/rest/meta/KSCsocc',
  },
  '15059122': {
    name: '스포츠센터 월회원 이용현황',
    endpoint: 'https://api.kcisa.kr/openapi/service/rest/meta/getKSCD0802',
  },
};

const DATA_FILES = [
  'centers.json',
  'courses.json',
  'videos.json',
  'notices.json',
  'utilization.json',
  'schema_audit.json',
];

// 24h in-memory cache for daily batch LLM/API cost control (< $1/month)
const proxyCache = new Map();
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    return { _error: err.message };
  }
}

function getDataInventory() {
  return DATA_FILES.map((name) => {
    const fp = path.join(DATA_DIR, name);
    const exists = fs.existsSync(fp);
    if (!exists) {
      return { file: name, ready: false, bytes: 0, records: 0 };
    }
    const stat = fs.statSync(fp);
    const parsed = readJsonSafe(fp);
    let records = 0;
    if (Array.isArray(parsed)) {
      records = parsed.length;
    } else if (parsed && typeof parsed === 'object') {
      const firstArr = Object.values(parsed).find((v) => Array.isArray(v));
      records = firstArr ? firstArr.length : Object.keys(parsed).length;
    }
    return {
      file: name,
      ready: Boolean(parsed && !parsed._error),
      bytes: stat.size,
      records,
      mtime: stat.mtime.toISOString(),
    };
  });
}

function fetchHttpsJson(targetUrl) {
  return new Promise((resolve, reject) => {
    const req = https.get(targetUrl, { timeout: 6000 }, (resp) => {
      let data = '';
      resp.on('data', (chunk) => {
        data += chunk;
      });
      resp.on('end', () => {
        try {
          resolve({ status: resp.statusCode, data: JSON.parse(data) });
        } catch {
          resolve({ status: resp.statusCode, raw: data.slice(0, 1000) });
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Upstream Open API timeout'));
    });
  });
}

async function handleApiRequest(req, res, parsedUrl) {
  const pathname = parsedUrl.pathname;

  if (pathname === '/api/health') {
    const inventory = getDataInventory();
    const readyCount = inventory.filter((f) => f.ready).length;
    return sendJson(res, 200, {
      status: 'ok',
      service: '오늘의 올팍핏 (Today\'s Olpark Fit)',
      organization: '한국체육산업개발(주) 공공데이터 활용 프로토타입',
      version: '1.0.0',
      uptime_seconds: Math.round((Date.now() - START_TIME) / 1000),
      live_api_key_configured: Boolean(DATA_GO_KR_API_KEY),
      datasets_ready: `${readyCount}/${DATA_FILES.length}`,
      cache_policy: '24h daily-batch cache (06:00 KST)',
      timestamp: new Date().toISOString(),
    });
  }

  if (pathname === '/api/datasets') {
    const inventory = getDataInventory();
    const audit = readJsonSafe(path.join(DATA_DIR, 'schema_audit.json'));
    return sendJson(res, 200, {
      portal_total_official: 57,
      portal_total_verified_2026_11: 58,
      integrated_ksponco_datasets: 12,
      integrated_external_apis: 3,
      files: inventory,
      schema_audit_loaded: Boolean(audit && !audit._error),
      schema_audit: audit,
    });
  }

  if (pathname === '/api/live-proxy') {
    const pk = parsedUrl.searchParams.get('pk') || '15056513';
    const meta = LIVE_API_ALLOWLIST[pk];
    if (!meta) {
      return sendJson(res, 400, {
        error: 'Unsupported or non-allowlisted dataset PK',
        allowed_pks: Object.keys(LIVE_API_ALLOWLIST),
      });
    }

    const cached = proxyCache.get(pk);
    if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
      return sendJson(res, 200, { ...cached.payload, cache_hit: true });
    }

    if (DATA_GO_KR_API_KEY) {
      try {
        const liveUrl = `${meta.endpoint}?serviceKey=${encodeURIComponent(DATA_GO_KR_API_KEY)}&pageNo=1&numOfRows=10&resultType=json`;
        const upstream = await fetchHttpsJson(liveUrl);
        const payload = {
          mode: 'live-api',
          pk,
          dataset_name: meta.name,
          fetched_at: new Date().toISOString(),
          cache_hit: false,
          upstream_status: upstream.status,
          payload: upstream.data || upstream.raw,
        };
        proxyCache.set(pk, { ts: Date.now(), payload });
        return sendJson(res, 200, payload);
      } catch (err) {
        // Fall through cleanly to snapshot mode on network errors
        console.warn(`[live-proxy] PK ${pk} live fetch fallback:`, err.message);
      }
    }

    const noticesRaw = readJsonSafe(path.join(DATA_DIR, 'notices.json'));
    const noticeList = Array.isArray(noticesRaw)
      ? noticesRaw
      : (noticesRaw && (noticesRaw.notices || noticesRaw.items)) || [];
    const matching = noticeList.filter((item) => String(item.source_pk || '') === String(pk));

    const payload = {
      mode: 'cached-snapshot',
      pk,
      dataset_name: meta.name,
      note: 'DATA_GO_KR_API_KEY 미설정 또는 오프라인 환경으로 검증된 일일 배치 스냅샷을 반환합니다.',
      fetched_at: new Date().toISOString(),
      cache_hit: false,
      count: matching.length > 0 ? matching.length : noticeList.slice(0, 5).length,
      items: matching.length > 0 ? matching : noticeList.slice(0, 5),
    };
    proxyCache.set(pk, { ts: Date.now(), payload });
    return sendJson(res, 200, payload);
  }

  return sendJson(res, 404, { error: 'API route not found', path: pathname });
}

function serveStaticFile(req, res, parsedUrl) {
  let relPath = decodeURIComponent(parsedUrl.pathname);
  if (relPath === '/' || relPath === '') {
    relPath = '/index.html';
  }

  // Strictly block path traversal and dotfile exposure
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
    return sendJson(res, 405, { error: 'Method Not Allowed' });
  }

  if (parsedUrl.pathname.startsWith('/api/')) {
    handleApiRequest(req, res, parsedUrl).catch((err) => {
      console.error('[api] Error:', err);
      sendJson(res, 500, { error: 'Internal Server Error' });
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
