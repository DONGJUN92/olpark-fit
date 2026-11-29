'use strict';

const path = require('path');
const { URL } = require('url');
const {
  CACHE_TTL_MS,
  LIVE_API_ALLOWLIST,
  proxyCache,
  resolveDataDir,
  enforceReadMethod,
  readJsonSafe,
  fetchHttpsJson,
  sendJson,
} = require('../lib/api-utils');

module.exports = async function handler(req, res) {
  if (!enforceReadMethod(req, res)) return;

  try {
    let pk = req.query && req.query.pk;
    if (!pk) {
      const parsed = new URL(req.url || '/', `https://${(req.headers && req.headers.host) || 'localhost'}`);
      pk = parsed.searchParams.get('pk');
    }
    pk = String(pk || '15056513').trim();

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

    const apiKey = process.env.DATA_GO_KR_API_KEY || '';
    if (apiKey) {
      try {
        const liveUrl = `${meta.endpoint}?serviceKey=${encodeURIComponent(apiKey)}&pageNo=1&numOfRows=10&resultType=json`;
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
        return sendJson(req, res, 200, payload);
      } catch (err) {
        console.warn(`[api/live-proxy] PK ${pk} live fetch fallback:`, err.message);
      }
    }

    const noticesRaw = readJsonSafe(path.join(resolveDataDir(), 'notices.json'));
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
    return sendJson(req, res, 200, payload);
  } catch (err) {
    console.error('[api/live-proxy] Error:', err);
    return sendJson(req, res, 500, { error: 'Internal Server Error' });
  }
};
