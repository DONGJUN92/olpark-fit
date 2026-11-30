'use strict';

const { URL } = require('url');
const {
  LIVE_API_ALLOWLIST,
  resolveDataDir,
  enforceReadMethod,
  resolveLiveOrSnapshot,
  sendJson,
} = require('../lib/api-utils');

module.exports = async function handler(req, res) {
  if (!enforceReadMethod(req, res)) return;

  try {
    let pk = req.query && req.query.pk;
    if (pk === undefined || pk === null) {
      const parsed = new URL(req.url || '/', `https://${(req.headers && req.headers.host) || 'localhost'}`);
      pk = parsed.searchParams.get('pk');
    }
    pk = String(pk || '').trim();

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

    const payload = await resolveLiveOrSnapshot(pk, meta, resolveDataDir());
    return sendJson(req, res, 200, payload);
  } catch (err) {
    console.error('[api/live-proxy] Error:', err);
    return sendJson(req, res, 500, { error: 'Internal Server Error' });
  }
};
