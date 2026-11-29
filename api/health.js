'use strict';

const {
  START_TIME,
  DATA_FILES,
  enforceReadMethod,
  getDataInventory,
  sendJson,
} = require('../lib/api-utils');

module.exports = function handler(req, res) {
  if (!enforceReadMethod(req, res)) return;

  try {
    const inventory = getDataInventory();
    const readyCount = inventory.filter((f) => f.ready).length;

    return sendJson(req, res, 200, {
      status: 'ok',
      service: "오늘의 올팍핏 (Today's Olpark Fit)",
      organization: '한국체육산업개발(주) 공공데이터 활용 프로토타입',
      version: '1.0.0',
      runtime: 'vercel-serverless',
      uptime_seconds: Math.round((Date.now() - START_TIME) / 1000),
      live_api_key_configured: Boolean(process.env.DATA_GO_KR_API_KEY),
      datasets_ready: `${readyCount}/${DATA_FILES.length}`,
      cache_policy: '24h daily-batch cache (06:00 KST)',
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[api/health] Error:', err);
    return sendJson(req, res, 500, { error: 'Internal Server Error' });
  }
};
