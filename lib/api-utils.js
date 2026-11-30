/**
 * Shared Vercel Serverless Function utilities for 오늘의 올팍핏 (Today's Olpark Fit)
 * Zero external npm dependencies (Node.js built-ins only)
 */

'use strict';

const fs = require('fs');
const https = require('https');
const path = require('path');

const START_TIME = Date.now();
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const FALLBACK_CACHE_TTL_MS = 60 * 1000;
const proxyCache = new Map();

const DATA_FILES = [
  'centers.json',
  'courses.json',
  'courses_index.json',
  'videos.json',
  'notices.json',
  'utilization.json',
  'schema_audit.json',
];

// Allowlisted KSPO&CO real-time KCISA Open API endpoints (verified data.go.kr PKs)
const LIVE_API_ALLOWLIST = {
  '15056513': {
    name: '올림픽공원 스포츠센터 정보',
    kind: 'notices',
    endpoint: 'https://api.kcisa.kr/openapi/service/rest/meta/KSCless',
  },
  '15059528': {
    name: '올림픽수영장 정보',
    kind: 'notices',
    endpoint: 'https://api.kcisa.kr/openapi/service/rest/meta/KSCswno',
  },
  '15059219': {
    name: '일산올림픽스포츠센터 정보',
    kind: 'notices',
    endpoint: 'https://api.kcisa.kr/openapi/service/rest/meta/KSCilsa',
  },
  '15059479': {
    name: '분당올림픽스포츠센터 정보',
    kind: 'notices',
    endpoint: 'https://api.kcisa.kr/openapi/service/rest/meta/KSCbuno',
  },
  '15057697': {
    name: '올팍축구장 정보',
    kind: 'notices',
    endpoint: 'https://api.kcisa.kr/openapi/service/rest/meta/KSCsocc',
  },
  '15059122': {
    name: '스포츠센터 월회원 이용현황',
    kind: 'utilization',
    endpoint: 'https://api.kcisa.kr/openapi/service/rest/meta12/getKSCD0802',
  },
};

function resolveDataDir() {
  const candidates = [
    path.join(__dirname, '..', 'public', 'data'),
    path.join(process.cwd(), 'public', 'data'),
    path.join(__dirname, '..', 'data'),
    path.join(process.cwd(), 'data'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'centers.json'))) {
      return dir;
    }
  }
  return candidates[0];
}

function sendJson(req, res, statusCode, payload) {
  const body = JSON.stringify(payload, null, 2);
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req && req.method === 'HEAD') {
    res.end();
    return;
  }
  res.end(body);
}

function enforceReadMethod(req, res) {
  const method = (req && req.method) || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    sendJson(req, res, 405, { error: 'Method Not Allowed' });
    return false;
  }
  return true;
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    return { _error: err.message };
  }
}

function countDatasetRecords(fileName, parsed) {
  if (!parsed || parsed._error) return 0;
  if (Array.isArray(parsed)) return parsed.length;

  switch (fileName) {
    case 'centers.json':
      return Array.isArray(parsed.centers) ? parsed.centers.length : 0;
    case 'courses.json':
    case 'courses_index.json':
      return Array.isArray(parsed.courses) ? parsed.courses.length : 0;
    case 'videos.json':
      return Array.isArray(parsed.videos) ? parsed.videos.length : 0;
    case 'notices.json':
      return Array.isArray(parsed.notices) ? parsed.notices.length : 0;
    case 'schema_audit.json':
      return Array.isArray(parsed.datasets) ? parsed.datasets.length : 0;
    case 'utilization.json': {
      const hc = parsed.hourly_congestion;
      if (hc && typeof hc === 'object') {
        let cells = 0;
        for (const scenarioMap of Object.values(hc)) {
          if (scenarioMap && typeof scenarioMap === 'object') {
            for (const slots of Object.values(scenarioMap)) {
              if (Array.isArray(slots)) cells += slots.length;
            }
          }
        }
        if (cells > 0) return cells;
      }
      return Array.isArray(parsed.monthly_series) ? parsed.monthly_series.length : 0;
    }
    default: {
      const firstArr = Object.values(parsed).find((v) => Array.isArray(v));
      return firstArr ? firstArr.length : Object.keys(parsed).length;
    }
  }
}

function getDataInventory() {
  const dataDir = resolveDataDir();
  return DATA_FILES.map((name) => {
    const fp = path.join(dataDir, name);
    if (!fs.existsSync(fp)) {
      return { file: name, ready: false, bytes: 0, records: 0 };
    }
    const stat = fs.statSync(fp);
    const parsed = readJsonSafe(fp);
    const records = countDatasetRecords(name, parsed);
    return {
      file: name,
      ready: Boolean(parsed && !parsed._error),
      bytes: stat.size,
      records,
      mtime: stat.mtime.toISOString(),
    };
  });
}

function buildSnapshotFallback(pk, meta, dataDir) {
  const targetDir = dataDir || resolveDataDir();

  // Dedicated monthly utilization/member snapshot for PK 15059122 (never fall back to notices!)
  if (String(pk) === '15059122' || meta.kind === 'utilization') {
    const utilRaw = readJsonSafe(path.join(targetDir, 'utilization.json'));
    const monthly = (utilRaw && Array.isArray(utilRaw.monthly_series)) ? utilRaw.monthly_series : [];
    const yearly = (utilRaw && Array.isArray(utilRaw.tennis_yearly_verified)) ? utilRaw.tennis_yearly_verified : [];
    const provenance = (utilRaw && utilRaw.monthly_series_provenance) || {};

    return {
      mode: 'cached-snapshot',
      data_type: 'monthly_utilization',
      source_file: 'utilization.json',
      pk,
      dataset_name: meta.name,
      endpoint: meta.endpoint,
      note: 'DATA_GO_KR_API_KEY 미설정 또는 오프라인 환경으로 검증된 스포츠센터 월별 이용현황·회원 추세 스냅샷(utilization.json)을 반환합니다.',
      fetched_at: new Date().toISOString(),
      cache_hit: false,
      count: monthly.length,
      provenance,
      tennis_yearly_verified: yearly,
      items: monthly,
    };
  }

  // Facility notice Open APIs (15056513 / 15059528 / 15059219 / 15059479 / 15057697)
  const noticesRaw = readJsonSafe(path.join(targetDir, 'notices.json'));
  const noticeList = Array.isArray(noticesRaw)
    ? noticesRaw
    : (noticesRaw && (noticesRaw.notices || noticesRaw.items)) || [];
  const matching = noticeList.filter((item) => String(item.source_pk || '') === String(pk));

  return {
    mode: 'cached-snapshot',
    data_type: 'facility_notices',
    source_file: 'notices.json',
    pk,
    dataset_name: meta.name,
    endpoint: meta.endpoint,
    note: 'DATA_GO_KR_API_KEY 미설정 또는 오프라인 환경으로 검증된 일일 배치 공지 스냅샷(notices.json)을 반환합니다.',
    fetched_at: new Date().toISOString(),
    cache_hit: false,
    count: matching.length,
    items: matching,
  };
}

function fetchHttpsJson(targetUrl) {
  return new Promise((resolve, reject) => {
    const req = https.get(
      targetUrl,
      {
        timeout: 6000,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'OlparkFit-Proxy/1.1',
        },
      },
      (resp) => {
        let data = '';
        resp.on('data', (chunk) => {
          data += chunk;
        });
        resp.on('end', () => {
          try {
            resolve({ status: resp.statusCode, data: JSON.parse(data) });
          } catch {
            resolve({ status: resp.statusCode, raw: data.slice(0, 1500) });
          }
        });
      }
    );
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Upstream Open API timeout'));
    });
  });
}

function resolveApiKeyForPk(pk) {
  const perPk = process.env[`KCISA_API_KEY_${pk}`];
  const raw = (perPk || process.env.DATA_GO_KR_API_KEY || '').trim();
  return raw;
}

function buildKeyCandidates(rawKey) {
  if (!rawKey) return [];
  const candidates = [];
  const looksEncoded = /%[0-9A-Fa-f]{2}/.test(rawKey);
  if (looksEncoded) {
    // Already URL-encoded key: try as-is first to avoid double-encoding (% -> %25)
    candidates.push(rawKey);
    try {
      const decoded = decodeURIComponent(rawKey);
      const reEncoded = encodeURIComponent(decoded);
      if (reEncoded !== rawKey) candidates.push(reEncoded);
    } catch {
      // ignore malformed percent sequence
    }
  } else {
    // Clean UUID/hex key or raw Base64 decoding key
    const encoded = encodeURIComponent(rawKey);
    candidates.push(encoded);
    if (encoded !== rawKey) candidates.push(rawKey);
  }
  return [...new Set(candidates)];
}

function extractKcisaItems(parsed) {
  if (!parsed || typeof parsed !== 'object') return [];
  const body = parsed.response && parsed.response.body;
  const rawItems = body && body.items && body.items.item;
  if (Array.isArray(rawItems)) return rawItems;
  if (rawItems && typeof rawItems === 'object') return [rawItems];
  return [];
}

async function resolveLiveOrSnapshot(pk, meta, dataDir) {
  const cached = proxyCache.get(pk);
  if (cached && Date.now() - cached.ts < cached.ttl) {
    return { ...cached.payload, cache_hit: true };
  }

  const rawKey = resolveApiKeyForPk(pk);
  if (rawKey) {
    const keyCandidates = buildKeyCandidates(rawKey);
    let lastUpstream = null;
    let lastErr = null;

    for (const keyParam of keyCandidates) {
      try {
        const liveUrl = `${meta.endpoint}?serviceKey=${keyParam}&numOfRows=10&pageNo=1`;
        const upstream = await fetchHttpsJson(liveUrl);
        lastUpstream = upstream;

        if (upstream.status === 200 && upstream.data) {
          const resultCode = String(upstream.data?.response?.header?.resultCode ?? '');
          const isOkCode = !resultCode || resultCode === '0000' || resultCode === '00';
          if (isOkCode) {
            const items = extractKcisaItems(upstream.data);
            const payload = {
              mode: 'live-api',
              data_type: meta.kind === 'utilization' ? 'monthly_utilization' : 'facility_notices',
              pk,
              dataset_name: meta.name,
              endpoint: meta.endpoint,
              fetched_at: new Date().toISOString(),
              cache_hit: false,
              upstream_status: 200,
              count: items.length,
              items,
              payload: upstream.data,
            };
            proxyCache.set(pk, { ts: Date.now(), ttl: CACHE_TTL_MS, payload });
            return payload;
          }
        }

        // Only retry alternate encoding variant on auth errors (401/403)
        if (upstream.status !== 401 && upstream.status !== 403) {
          break;
        }
      } catch (err) {
        lastErr = err;
        break;
      }
    }

    // Graceful fallback: never serve empty 403/5xx payload to citizens
    const fallback = buildSnapshotFallback(pk, meta, dataDir);
    const upstreamMsg =
      (lastUpstream && lastUpstream.data && (lastUpstream.data.message || lastUpstream.data?.response?.header?.resultMsg)) ||
      (lastErr && lastErr.message) ||
      'Upstream Open API unavailable';
    const payload = {
      ...fallback,
      mode: 'cached-snapshot-fallback',
      upstream_status: lastUpstream ? lastUpstream.status : 0,
      upstream_message: String(upstreamMsg).slice(0, 200),
      fallback_reason:
        '업스트림 KCISA 인증/응답 오류로 검증된 배치 스냅샷을 안전 폴백 반환합니다. (문화공공데이터광장 api.kcisa.kr 서비스별 개별 인증키·활용승인 상태 확인 필요)',
    };
    proxyCache.set(pk, { ts: Date.now(), ttl: FALLBACK_CACHE_TTL_MS, payload });
    return payload;
  }

  const payload = buildSnapshotFallback(pk, meta, dataDir);
  proxyCache.set(pk, { ts: Date.now(), ttl: CACHE_TTL_MS, payload });
  return payload;
}

module.exports = {
  START_TIME,
  CACHE_TTL_MS,
  FALLBACK_CACHE_TTL_MS,
  proxyCache,
  DATA_FILES,
  LIVE_API_ALLOWLIST,
  resolveDataDir,
  sendJson,
  enforceReadMethod,
  readJsonSafe,
  countDatasetRecords,
  getDataInventory,
  buildSnapshotFallback,
  fetchHttpsJson,
  resolveApiKeyForPk,
  resolveLiveOrSnapshot,
};
