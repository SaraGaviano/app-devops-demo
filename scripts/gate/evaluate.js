'use strict';
// Logica pura del gate TEST/PROD (spec §9.4, decisioni-demo §4).
// Nessun I/O: la lettura di ServiceNow passa da `reader` (iniettato), cosi' e' testabile.
// Fail closed: ogni dato mancante o non leggibile produce DENY / UNAVAILABLE, mai ALLOW.

const DECISION = Object.freeze({ ALLOW: 'ALLOW', WAIT: 'WAIT', DENY: 'DENY', UNAVAILABLE: 'UNAVAILABLE' });
const RANK = { ALLOW: 0, WAIT: 1, UNAVAILABLE: 2, DENY: 3 };

const DEFAULT_CONFIG = Object.freeze({
  // Etichette (non valori numerici) lette dalle choice dell'istanza.
  labels: { implement: 'Implement', canceled: 'Canceled', review: 'Review', closed: 'Closed' },
  taskLabels: { closed: 'Closed', canceled: 'Canceled' },
  requiredChangeType: 'normal',
  authTaskType: 'review', // CTASK "Autorizzazione funzionale rilascio in TEST"
  collaudoTaskType: 'testing', // CTASK "Collaudo funzionale in TEST"
  positiveCloseCodes: ['successful'],
  enforceWindow: true,
});

class SnUnavailableError extends Error {
  constructor(message) { super(message); this.name = 'SnUnavailableError'; }
}

function reason(decision, code, message, change) {
  return { decision, code, message, ...(change ? { change } : {}) };
}

function combine(reasons) {
  let decision = DECISION.ALLOW;
  for (const r of reasons) if (RANK[r.decision] > RANK[decision]) decision = r.decision;
  return decision;
}

const REQUIRED_MANIFEST_FIELDS = ['package_id', 'version', 'artifact_digest', 'build_id', 'change_ids'];

function validateManifest(manifest) {
  const out = [];
  if (!manifest || typeof manifest !== 'object') {
    return [reason(DECISION.DENY, 'MANIFEST_MISSING', 'Manifest assente o non leggibile.')];
  }
  for (const f of REQUIRED_MANIFEST_FIELDS) {
    if (manifest[f] === undefined || manifest[f] === null || manifest[f] === '') {
      out.push(reason(DECISION.DENY, 'MANIFEST_INVALID', `Manifest: campo obbligatorio mancante "${f}".`));
    }
  }
  if (Array.isArray(manifest.change_ids)) {
    if (manifest.change_ids.length === 0) {
      out.push(reason(DECISION.DENY, 'MANIFEST_INVALID', 'Manifest: nessuna CHG dichiarata in change_ids.'));
    }
    manifest.change_ids.forEach((c, i) => {
      if (!c || !/^CHG\d{7,}$/.test(c.number || '') || !c.sys_id) {
        out.push(reason(DECISION.DENY, 'MANIFEST_INVALID', `Manifest: change_ids[${i}] deve avere "number" (CHGxxxxxxx) e "sys_id".`));
      }
    });
  } else if (manifest.change_ids !== undefined) {
    out.push(reason(DECISION.DENY, 'MANIFEST_INVALID', 'Manifest: change_ids deve essere un array.'));
  }
  return out;
}

// "2026-12-01 10:00:00" (UTC, formato Table API) -> ms; null se vuoto; NaN se non valido
function parseSnDate(s) {
  if (s === undefined || s === null || s === '') return null;
  const t = Date.parse(`${String(s).replace(' ', 'T')}Z`);
  return t;
}

function choiceValue(choices, label) {
  return choices && Object.prototype.hasOwnProperty.call(choices, label) ? choices[label] : undefined;
}

async function evaluateChange(declared, ctx, choices) {
  const { env, reader, now, config } = ctx;
  const n = declared.number;
  const out = [];
  const push = (d, c, m) => out.push(reason(d, c, `${n}: ${m}`, n));

  const found = await reader.findChangesByNumber(n);
  if (!Array.isArray(found) || found.length === 0) { push(DECISION.DENY, 'CHG_NOT_FOUND', 'CHG non trovata su ServiceNow.'); return out; }
  if (found.length > 1) {
    push(DECISION.DENY, 'CHG_AMBIGUOUS', `il numero corrisponde a ${found.length} record: riferimento ambiguo, impossibile stabilire la CHG autorevole.`);
    return out;
  }
  const chg = found[0];
  if (chg.sys_id !== declared.sys_id) {
    push(DECISION.DENY, 'CHG_SYSID_MISMATCH', 'il sys_id nel manifest non corrisponde al record su ServiceNow.');
    return out;
  }
  for (const f of ['state', 'approval', 'type']) {
    if (chg[f] === undefined || chg[f] === null || chg[f] === '') {
      push(DECISION.DENY, 'FIELD_MISSING', `campo "${f}" non disponibile sulla CHG.`);
      return out;
    }
  }

  const L = config.labels;
  const vImpl = choiceValue(choices.state, L.implement);
  const vCanc = choiceValue(choices.state, L.canceled);
  const vRev = choiceValue(choices.state, L.review);
  const vClosed = choiceValue(choices.state, L.closed);
  if ([vImpl, vCanc, vRev, vClosed].some((v) => v === undefined)) {
    push(DECISION.DENY, 'STATE_CHOICE_MISSING', 'impossibile risolvere gli stati dalle choice dell\'istanza.');
    return out;
  }

  if (chg.type !== config.requiredChangeType) {
    push(DECISION.DENY, 'CHG_NOT_NORMAL', `tipo "${chg.type}", atteso "${config.requiredChangeType}".`);
  }
  if (chg.state === vCanc) { push(DECISION.DENY, 'CHG_CANCELED', 'CHG annullata.'); return out; }
  if (chg.approval === 'rejected') { push(DECISION.DENY, 'CHG_REJECTED', 'CHG rifiutata.'); return out; }
  if (chg.approval !== 'approved') {
    push(DECISION.DENY, 'CHG_NOT_APPROVED', `CHG non approvata (approval="${chg.approval}").`);
    return out;
  }
  if (chg.state === vRev || chg.state === vClosed) {
    push(DECISION.DENY, 'CHG_PAST_IMPLEMENT', 'CHG oltre la fase Implement (Review/Closed): autorizzazione non piu\' valida per un nuovo rilascio.');
    return out;
  }
  if (chg.state !== vImpl) {
    push(DECISION.WAIT, 'CHG_NOT_IN_IMPLEMENT', 'CHG approvata ma non ancora in Implement: rilascio non ancora consentito.');
  }

  if (config.enforceWindow) {
    const s = parseSnDate(chg.start_date);
    const e = parseSnDate(chg.end_date);
    if (Number.isNaN(s) || Number.isNaN(e) || (s === null) !== (e === null)) {
      push(DECISION.DENY, 'WINDOW_INVALID', 'finestra pianificata incompleta o non valida.');
    } else if (s !== null) {
      if (now < s) push(DECISION.WAIT, 'WINDOW_NOT_OPEN', 'finestra di cambio non ancora aperta.');
      else if (now > e) push(DECISION.DENY, 'WINDOW_EXPIRED', 'finestra di cambio scaduta.');
    }
  }

  // CTASK funzionali
  const tClosed = choiceValue(choices.taskState, config.taskLabels.closed);
  const tCanc = choiceValue(choices.taskState, config.taskLabels.canceled);
  if (tClosed === undefined || tCanc === undefined) {
    push(DECISION.DENY, 'STATE_CHOICE_MISSING', 'impossibile risolvere gli stati dei CTASK dalle choice dell\'istanza.');
    return out;
  }
  const tasks = await reader.findChangeTasks(chg.sys_id);
  const required = env === 'prod'
    ? [[config.authTaskType, 'autorizzazione funzionale'], [config.collaudoTaskType, 'collaudo TEST']]
    : [[config.authTaskType, 'autorizzazione funzionale']];
  for (const [type, label] of required) {
    const ofType = tasks.filter((t) => t.change_task_type === type);
    if (ofType.length === 0) { push(DECISION.DENY, 'CTASK_MISSING', `CTASK di ${label} (tipo ${type}) assente.`); continue; }
    for (const t of ofType) {
      if (t.state === tCanc) push(DECISION.DENY, 'CTASK_CANCELED', `${t.number} (${label}) annullato.`);
      else if (t.state !== tClosed) push(DECISION.WAIT, 'CTASK_OPEN', `${t.number} (${label}) non ancora chiuso.`);
      else if (!config.positiveCloseCodes.includes(t.close_code)) {
        push(DECISION.DENY, 'CTASK_NOT_SUCCESSFUL', `${t.number} (${label}) chiuso con esito "${t.close_code || 'vuoto'}".`);
      }
    }
  }
  return out;
}

function evaluateRelease(ctx) {
  const { env, manifest, artifactDigest, cast, testEvidence, testRun, detectedChangeNumbers } = ctx;
  const out = validateManifest(manifest);
  if (out.length) return out;

  if (!artifactDigest || artifactDigest !== manifest.artifact_digest) {
    out.push(reason(DECISION.DENY, 'DIGEST_MISMATCH', 'il digest dell\'artefatto non corrisponde a quello del manifest.'));
  }
  if (env === 'test') {
    if (!cast) out.push(reason(DECISION.DENY, 'CAST_MISSING', 'evidenza CAST assente.'));
    else if (cast.digest !== manifest.artifact_digest) out.push(reason(DECISION.DENY, 'CAST_DIGEST_MISMATCH', 'l\'evidenza CAST si riferisce a un altro artefatto.'));
    else if (cast.result !== 'OK') out.push(reason(DECISION.DENY, 'CAST_KO', `CAST con esito "${cast.result}": rilascio in TEST bloccato.`));
  } else {
    if (!testEvidence) {
      out.push(reason(DECISION.DENY, 'TEST_EVIDENCE_MISSING', 'nessuna evidenza di accettazione in TEST per questo artefatto.'));
    } else {
      if (testEvidence.digest !== manifest.artifact_digest) {
        out.push(reason(DECISION.DENY, 'TEST_DIGEST_MISMATCH', 'il digest dell\'artefatto da rilasciare in PROD e\' diverso da quello accettato in TEST.'));
      }
      if (testEvidence.deploy_status !== 'success') out.push(reason(DECISION.DENY, 'TEST_NOT_DEPLOYED', 'deploy in TEST non riuscito o non registrato.'));
      if (testEvidence.cast_result !== 'OK') out.push(reason(DECISION.DENY, 'TEST_CAST_NOT_OK', 'l\'artefatto non ha CAST OK in TEST.'));
      if (!testRun || testRun.conclusion !== 'success' || testRun.path !== '.github/workflows/release-test.yml' || testRun.head_branch !== 'main') {
        out.push(reason(DECISION.DENY, 'TEST_RUN_NOT_VALID', 'la run TEST indicata non e\' una esecuzione riuscita di release-test.yml su main.'));
      }
    }
  }
  // Completezza (T22): ogni CHG presente nei commit deve essere dichiarata nel manifest.
  const declared = new Set((manifest.change_ids || []).map((c) => c.number));
  for (const n of detectedChangeNumbers || []) {
    if (!declared.has(n)) out.push(reason(DECISION.DENY, 'UNDECLARED_CHANGE', `${n} compare nei commit ma non e' nel manifest: rigenerare manifest e artefatto.`, n));
  }
  return out;
}

async function evaluate(ctx0) {
  const ctx = { ...ctx0, config: { ...DEFAULT_CONFIG, ...(ctx0.config || {}) }, now: ctx0.now ?? Date.now() };
  if (ctx.env !== 'test' && ctx.env !== 'prod') {
    return { decision: DECISION.DENY, reasons: [reason(DECISION.DENY, 'CONFIG_INVALID', `ambiente "${ctx.env}" non valido (test|prod).`)] };
  }
  const reasons = evaluateRelease(ctx);
  if (reasons.some((r) => r.code === 'MANIFEST_MISSING' || r.code === 'MANIFEST_INVALID')) {
    return { decision: combine(reasons), reasons };
  }
  try {
    const [state, taskState] = await Promise.all([
      ctx.reader.getChoices('change_request', 'state'),
      ctx.reader.getChoices('change_task', 'state'),
    ]);
    const choices = { state, taskState };
    for (const declared of ctx.manifest.change_ids) {
      reasons.push(...(await evaluateChange(declared, ctx, choices)));
    }
  } catch (e) {
    if (e instanceof SnUnavailableError) {
      reasons.push(reason(DECISION.UNAVAILABLE, 'SN_UNAVAILABLE', `ServiceNow non disponibile: ${e.message} (fail closed).`));
    } else {
      reasons.push(reason(DECISION.DENY, 'GATE_ERROR', `errore inatteso nel gate: ${e.message}`));
    }
  }
  return { decision: combine(reasons), reasons };
}

// Ripete la valutazione finche' il risultato e' WAIT, fino al timeout (poi DENY esplicito).
async function evaluateWithWait(evaluateFn, { timeoutMs, pollMs, sleep, clock }) {
  const start = clock();
  for (;;) {
    const res = await evaluateFn();
    if (res.decision !== DECISION.WAIT) return res;
    if (clock() - start + pollMs > timeoutMs) {
      return {
        decision: DECISION.DENY,
        timedOut: true,
        reasons: [...res.reasons, reason(DECISION.DENY, 'WAIT_TIMEOUT', `condizioni in attesa non soddisfatte entro ${Math.round(timeoutMs / 1000)} s.`)],
      };
    }
    await sleep(pollMs);
  }
}

module.exports = { evaluate, evaluateWithWait, validateManifest, SnUnavailableError, DECISION, DEFAULT_CONFIG };
