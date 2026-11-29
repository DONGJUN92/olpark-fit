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
const proxyCache = new Map();

const DATA_FILES = [
  'centers.json',
  'courses.json',
  'videos.json',
  'notices.json',
  'utilization.json',
  'schema_audit.json',
];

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

function getDataInventory() {
  const dataDir = resolveDataDir();
  return DATA_FILES.map((name) => {
    const fp = path.join(dataDir, name);
    if (!fs.existsSync(fp)) {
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

module.exports = {
  START_TIME,
  CACHE_TTL_MS,
  proxyCache,
  DATA_FILES,
  LIVE_API_ALLOWLIST,
  resolveDataDir,
  sendJson,
  enforceReadMethod,
  readJsonSafe,
  getDataInventory,
  fetchHttpsJson,
};
