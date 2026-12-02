'use strict';
// Completezza del manifest (T22): CHG citate nei commit/branch dall'ultimo rilascio.
const { execFileSync } = require('node:child_process');

function extractChangeNumbers(text) {
  return [...new Set(String(text).match(/CHG\d{7,}/g) || [])].sort();
}

function lastProdTag(cwd) {
  try {
    const out = execFileSync('git', ['tag', '--list', 'prod-*', '--sort=-creatordate'], { cwd, encoding: 'utf8' }).trim().split('\n').filter(Boolean);
    return out[0] || null;
  } catch { return null; }
}

function detectChangeNumbers({ cwd = process.cwd(), baseRef } = {}) {
  const base = baseRef || lastProdTag(cwd);
  const range = base ? [`${base}..HEAD`] : ['HEAD'];
  const log = execFileSync('git', ['log', ...range, '--format=%s%n%b%n%D'], { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return { base, numbers: extractChangeNumbers(log) };
}

module.exports = { extractChangeNumbers, detectChangeNumbers };
