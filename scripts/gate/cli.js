#!/usr/bin/env node
'use strict';
// Uso: node scripts/gate/cli.js --env test|prod --manifest <file> --artifact <file.tgz> [--cast <file>] [--test-evidence <file> --test-run <file>] [--out gate-result.json]
// Exit code: 0 ALLOW | 10 DENY | 11 timeout di attesa | 12 ServiceNow non disponibile | 13 errore di configurazione
const fs = require('node:fs');
const crypto = require('node:crypto');
const { evaluate, evaluateWithWait, DECISION } = require('./evaluate');
const { createReader } = require('./servicenow');
const { detectChangeNumbers } = require('./completeness');

function parseArgs(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!argv[i].startsWith('--')) throw new Error(`argomento inatteso: ${argv[i]}`);
    a[argv[i].slice(2)] = argv[i + 1];
  }
  return a;
}
function readJson(p) {
  if (!p || !fs.existsSync(p)) return null;
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; }
}
function sha256File(p) {
  if (!p || !fs.existsSync(p)) return null;
  return `sha256:${crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')}`;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const out = args.out || 'gate-result.json';
  const env = args.env;
  const manifest = readJson(args.manifest);
  const waitTimeoutMs = Number(process.env.GATE_WAIT_TIMEOUT_SECONDS || 120) * 1000;
  const pollMs = Number(process.env.GATE_POLL_SECONDS || 15) * 1000;

  let reader;
  let initError = null;
  try {
    reader = createReader({
      instanceUrl: process.env.SN_INSTANCE_URL, user: process.env.SN_GATE_USER, password: process.env.SN_GATE_PASSWORD,
    });
  } catch (e) { initError = e; }

  let detected = [];
  let base = null;
  try { ({ numbers: detected, base } = detectChangeNumbers({ baseRef: process.env.GATE_BASE_REF })); } catch (e) { initError = initError || e; }

  const evalOnce = async () => {
    if (initError) {
      return { decision: DECISION.UNAVAILABLE, reasons: [{ decision: DECISION.UNAVAILABLE, code: 'SN_UNAVAILABLE', message: `${initError.message} (fail closed).` }] };
    }
    return evaluate({
      env, manifest, reader,
      artifactDigest: sha256File(args.artifact),
      cast: readJson(args.cast),
      testEvidence: readJson(args['test-evidence']),
      testRun: readJson(args['test-run']),
      detectedChangeNumbers: detected,
      config: { enforceWindow: process.env.GATE_ENFORCE_WINDOW !== 'false' },
    });
  };
  const result = await evaluateWithWait(evalOnce, {
    timeoutMs: waitTimeoutMs, pollMs, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), clock: Date.now,
  });

  const record = {
    environment: env,
    decision: result.decision,
    timed_out: Boolean(result.timedOut),
    evaluated_at: new Date().toISOString(),
    package_id: manifest && manifest.package_id,
    artifact_digest: manifest && manifest.artifact_digest,
    changes: manifest && Array.isArray(manifest.change_ids) ? manifest.change_ids.map((c) => c.number) : [],
    commit_scan_base: base,
    reasons: result.reasons,
    run_url: process.env.GITHUB_SERVER_URL ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null,
  };
  fs.writeFileSync(out, `${JSON.stringify(record, null, 2)}\n`);

  const lines = [`## Gate ${String(env).toUpperCase()}: ${result.decision}`, '', ...(result.reasons.length ? result.reasons.map((r) => `- **${r.decision}** \`${r.code}\` ${r.message}`) : ['- Tutte le condizioni soddisfatte.'])];
  console.log(lines.join('\n'));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `decision=${result.decision}\n`);

  if (result.decision === DECISION.ALLOW) return 0;
  if (result.decision === DECISION.UNAVAILABLE) return 12;
  return result.timedOut ? 11 : 10;
}

main().then((c) => process.exit(c), (e) => { console.error(`Gate: errore di configurazione: ${e.message}`); process.exit(13); });
