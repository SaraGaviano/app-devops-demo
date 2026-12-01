#!/usr/bin/env node
'use strict';
// CAST simulato (DD05): nessuna analisi reale, l'esito e' scelto al lancio (OK|KO).
// Scrive l'evidenza; la decisione di bloccare il rilascio spetta al gate.
const fs = require('node:fs');

function castEvidence({ result, digest, runId = 'local', now = new Date() }) {
  if (result !== 'OK' && result !== 'KO') throw new Error(`esito CAST non valido: "${result}" (OK|KO)`);
  if (!digest) throw new Error('digest mancante');
  return { tool: 'CAST (simulato)', result, digest, run_id: String(runId), executed_at: now.toISOString() };
}

if (require.main === module) {
  const [result, digest, out] = process.argv.slice(2);
  try {
    const ev = castEvidence({ result, digest, runId: process.env.GITHUB_RUN_ID });
    fs.writeFileSync(out, `${JSON.stringify(ev, null, 2)}\n`);
    console.log(`CAST simulato: ${ev.result} su ${ev.digest}`);
  } catch (e) { console.error(e.message); process.exit(13); }
}

module.exports = { castEvidence };
