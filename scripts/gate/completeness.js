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

// Solo i commit che toccano il CONTENUTO del pacchetto contano per il perimetro (spec 9.4: il manifest
// rappresenta le modifiche effettive dell'artefatto). Le stesse esclusioni di scripts/release/package.sh.
const NOT_PACKAGED = ['.github', 'scripts', 'tests', 'release', 'docs'].map((d) => `:(exclude)${d}`);

function detectChangeNumbers({ cwd = process.cwd(), baseRef } = {}) {
  const base = baseRef || lastProdTag(cwd);
  const range = base ? [`${base}..HEAD`] : ['HEAD'];
  const log = execFileSync('git', ['log', ...range, '--format=%s%n%b%n%D', '--', '.', ...NOT_PACKAGED], { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return { base, numbers: extractChangeNumbers(log) };
}

module.exports = { extractChangeNumbers, detectChangeNumbers };
