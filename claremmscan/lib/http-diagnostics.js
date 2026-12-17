'use strict';

const { randomUUID } = require('node:crypto');

function writeDiagnostic(event) {
  if (process.env.RASTRO_DIAGNOSTICS === '1') {
    process.stdout.write(JSON.stringify(event) + '\n');
  }
}

function observeResponse(endpoint, handler) {
  return async (req, res) => {
    const id = randomUUID();
    const started = performance.now();
    res.setHeader('X-Request-Id', id);
    res.setHeader('Cache-Control', 'no-store');
    let failed = false;
    try {
      return await handler(req, res, id);
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      if (process.env.RASTRO_DIAGNOSTICS === '1') {
        const status = failed ? 500 : res.statusCode;
        writeDiagnostic({
          event: 'http.response', endpoint, id, status,
          ms: Math.round(performance.now() - started),
          rssBytes: process.memoryUsage.rss(),
        });
      }
    }
  };
}

module.exports = { observeResponse, writeDiagnostic };
