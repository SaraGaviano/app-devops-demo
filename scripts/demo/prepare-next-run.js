#!/usr/bin/env node
'use strict';
// Prepara il repo per una nuova demo: legge la CHG da ServiceNow (SOLA LETTURA, con l'utente del gate)
// e riscrive release/manifest.json con numero e sys_id. Di default NON scrive (dry-run): serve --apply.
// Uso: node scripts/demo/prepare-next-run.js CHG0030040 [--feature 56] [--apply]
// Variabili: SN_INSTANCE_URL, SN_GATE_USER, SN_GATE_PASSWORD (nel tuo terminale; mai nel repo).
const fs = require('node:fs');
const path = require('node:path');
const { createReader } = require('../gate/servicenow');

async function prepare({ numbers, features = [], reader }) {
  const change_ids = [];
  for (const n of numbers) {
    if (!/^CHG\d{7,}$/.test(n)) throw new Error(`numero CHG non valido: ${n}`);
    const found = await reader.findChangesByNumber(n);
    if (found.length === 0) throw new Error(`${n}: non trovata su ServiceNow`);
    if (found.length > 1) throw new Error(`${n}: il numero corrisponde a ${found.length} record (duplicato sull'istanza): usare una CHG con numero univoco`);
    change_ids.push({ number: n, sys_id: found[0].sys_id, _state: found[0].state_label, _approval: found[0].approval });
  }
  return { feature_ids: features, change_ids: change_ids.map(({ number, sys_id }) => ({ number, sys_id })), report: change_ids };
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const fi = args.indexOf('--feature');
  const features = fi >= 0 ? String(args[fi + 1]).split(',') : [];
  const numbers = args.filter((a, i) => /^CHG/.test(a) && args[i - 1] !== '--feature');
  if (!numbers.length) { console.error('uso: prepare-next-run.js CHGxxxxxxx [CHGyyyyyyy] [--feature 56] [--apply]'); process.exit(13); }
  const reader = createReader({ instanceUrl: process.env.SN_INSTANCE_URL, user: process.env.SN_GATE_USER, password: process.env.SN_GATE_PASSWORD });
  const r = await prepare({ numbers, features, reader });
  for (const c of r.report) console.log(`${c.number}  sys_id=${c.sys_id}  stato=${c._state}  approval=${c._approval}`);
  const manifest = { feature_ids: r.feature_ids, change_ids: r.change_ids };
  const out = path.join(__dirname, '../../release/manifest.json');
  if (!apply) { console.log('\nDry-run: nuovo release/manifest.json (non scritto, usa --apply):\n' + JSON.stringify(manifest, null, 2)); return; }
  fs.writeFileSync(out, `${JSON.stringify(manifest, null, 2)}\n`);
  console.log(`\nScritto ${out}. Ora: git add release/manifest.json && git commit && git push (con il tuo ok).`);
}

if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { prepare };
