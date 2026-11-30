'use strict';

const path = require('path');
const {
  resolveDataDir,
  enforceReadMethod,
  getDataInventory,
  readJsonSafe,
  sendJson,
} = require('../lib/api-utils');

module.exports = function handler(req, res) {
  if (!enforceReadMethod(req, res)) return;

  try {
    const inventory = getDataInventory();
    const audit = readJsonSafe(path.join(resolveDataDir(), 'schema_audit.json'));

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
  } catch (err) {
    console.error('[api/datasets] Error:', err);
    return sendJson(req, res, 500, { error: 'Internal Server Error' });
  }
};
