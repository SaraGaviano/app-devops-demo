#!/usr/bin/env node
'use strict';
// Costruisce il JSON `change-request-details` per servicenow-devops-update-change: solo work_notes.
// Uso: build-note.js <ambiente> <gate-result.json> [deploy-evidence.json]  -> scrive details=<json> su GITHUB_OUTPUT (o stdout)
const fs = require('node:fs');
const { buildNote } = require('./write-evidence');

// Solo a PROD riuscito (gate ALLOW e deploy success) aggiunge il campo che segnala il rilascio sulla CHG:
// in ServiceNow innesca la chiusura dei CTASK Implementation. In ogni altro caso scrive solo la work note.
function detailsFor({ environment, gate, deploy }) {
  const details = { work_notes: buildNote({ gate, deploy, environment }) };
  if (environment === 'prod' && gate && gate.decision === 'ALLOW' && deploy && deploy.deploy_status === 'success') {
    details.x_snc_chg_demo_prod_release = [deploy.finished_at, gate.package_id, gate.run_url].filter(Boolean).join(' | ');
  }
  return JSON.stringify(details);
}

if (require.main === module) {
  const [environment, gatePath, deployPath] = process.argv.slice(2);
  const read = (p) => (p && fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null);
  const gate = read(gatePath);
  if (!gate) { console.error('gate-result mancante: nessuna evidenza da scrivere'); process.exit(13); }
  const line = `details=${detailsFor({ environment, gate, deploy: read(deployPath) })}`;
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`); else console.log(line);
}

module.exports = { detailsFor };
