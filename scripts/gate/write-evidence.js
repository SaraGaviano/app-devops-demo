#!/usr/bin/env node
'use strict';
// Scrive esito del gate / deploy nelle work notes di ogni CHG del manifest.
// Usa un'identita' DIVERSA da quella di sola lettura del gate (SN_EVIDENCE_USER/PASSWORD): minimo privilegio.
// Non approva e non cambia lo stato delle CHG. Nessun segreto nelle note.
const fs = require('node:fs');

function buildNote({ gate, deploy, environment }) {
  const lines = [`[Pipeline ${String(environment).toUpperCase()}] Gate: ${gate.decision}`];
  if (gate.package_id) lines.push(`Pacchetto: ${gate.package_id}`);
  if (gate.artifact_digest) lines.push(`Digest: ${gate.artifact_digest}`);
  for (const r of gate.reasons || []) lines.push(`- ${r.decision} ${r.code}: ${r.message}`);
  if (deploy) lines.push(`Deploy ${environment}: ${deploy.deploy_status || deploy.status || 'sconosciuto'}${deploy.finished_at ? ` (${deploy.finished_at})` : ''}`);
  if (gate.run_url) lines.push(`Run: ${gate.run_url}`);
  return lines.join('\n');
}

async function writeEvidence({ instanceUrl, user, password, manifest, note, only, fetchImpl = globalThis.fetch, timeoutMs = 30000 }) {
  if (!instanceUrl || !user || !password) throw new Error('credenziali di scrittura evidenze non configurate');
  const base = String(instanceUrl).replace(/\/+$/, '');
  const auth = `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
  const failures = [];
  for (const c of manifest.change_ids.filter((x) => !only || x.number === only)) {
    const res = await fetchImpl(`${base}/api/now/table/change_request/${c.sys_id}?sysparm_fields=number`, {
      method: 'PATCH',
      headers: { Authorization: auth, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ work_notes: note }),
      signal: AbortSignal.timeout(timeoutMs),
    }).catch((e) => ({ ok: false, status: e.name === 'TimeoutError' ? 'timeout' : 'errore di rete' }));
    if (!res.ok) failures.push(`${c.number}: ${typeof res.status === 'number' ? `HTTP ${res.status}` : res.status}`);
  }
  if (failures.length) throw new Error(`scrittura evidenze fallita: ${failures.join('; ')}`);
}

if (require.main === module) {
  const [environment, gatePath, manifestPath, deployPath, onlyArg] = process.argv.slice(2);
  const read = (p) => (p && fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null);
  const gate = read(gatePath);
  const manifest = read(manifestPath);
  if (!gate || !manifest) { console.error('gate-result o manifest mancante: nessuna evidenza da scrivere'); process.exit(13); }
  writeEvidence({
    instanceUrl: process.env.SN_INSTANCE_URL, user: process.env.SN_EVIDENCE_USER, password: process.env.SN_EVIDENCE_PASSWORD,
    manifest, only: onlyArg, note: buildNote({ gate, deploy: read(deployPath), environment }),
  }).then(() => console.log('Evidenze scritte sulle CHG del manifest.'), (e) => { console.error(e.message); process.exit(1); });
}

module.exports = { buildNote, writeEvidence };
