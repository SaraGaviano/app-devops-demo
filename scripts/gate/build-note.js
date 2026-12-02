#!/usr/bin/env node
'use strict';
// Costruisce il JSON `change-request-details` per servicenow-devops-update-change: solo work_notes.
// Uso: build-note.js <ambiente> <gate-result.json> [deploy-evidence.json]  -> scrive details=<json> su GITHUB_OUTPUT (o stdout)
const fs = require('node:fs');
const { buildNote } = require('./write-evidence');

function detailsFor({ environment, gate, deploy }) {
  return JSON.stringify({ work_notes: buildNote({ gate, deploy, environment }) });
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
