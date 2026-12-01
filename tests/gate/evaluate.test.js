'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluate, evaluateWithWait } = require('../../scripts/gate/evaluate');
const { STATE, TASK_STATE, DIGEST, makeChange, makeTasks, fakeReader, manifestFor, happy } = require('./helpers');

const codes = (r) => r.reasons.map((x) => x.code);

test('ALLOW TEST: tutte le condizioni soddisfatte', async () => {
  const r = await evaluate(happy('test').ctx);
  assert.equal(r.decision, 'ALLOW'); assert.deepEqual(r.reasons, []);
});
test('ALLOW PROD: stesso digest di TEST, collaudo chiuso', async () => {
  const r = await evaluate(happy('prod').ctx);
  assert.equal(r.decision, 'ALLOW');
});

// --- T09
test('T09 CHG annullata -> DENY', async () => {
  const h = happy(); h.chg.state = STATE.Canceled;
  assert.deepEqual(codes(await evaluate(h.ctx)), ['CHG_CANCELED']);
});
test('T09 CHG rifiutata -> DENY', async () => {
  const h = happy(); h.chg.approval = 'rejected';
  const r = await evaluate(h.ctx);
  assert.equal(r.decision, 'DENY'); assert.deepEqual(codes(r), ['CHG_REJECTED']);
});
test('CHG con approvazione non ottenuta -> DENY', async () => {
  const h = happy(); h.chg.approval = 'requested';
  assert.deepEqual(codes(await evaluate(h.ctx)), ['CHG_NOT_APPROVED']);
});
test('CHG gia\' in Review o Closed -> DENY', async () => {
  for (const s of [STATE.Review, STATE.Closed]) {
    const h = happy(); h.chg.state = s;
    assert.deepEqual(codes(await evaluate(h.ctx)), ['CHG_PAST_IMPLEMENT']);
  }
});
test('CHG approvata ma ancora in Scheduled -> WAIT', async () => {
  const h = happy(); h.chg.state = STATE.Scheduled;
  const r = await evaluate(h.ctx);
  assert.equal(r.decision, 'WAIT'); assert.deepEqual(codes(r), ['CHG_NOT_IN_IMPLEMENT']);
});
test('CHG non Normal -> DENY', async () => {
  const h = happy(); h.chg.type = 'standard';
  assert.deepEqual(codes(await evaluate(h.ctx)), ['CHG_NOT_NORMAL']);
});

// --- T10
test('T10 CAST KO -> DENY (TEST)', async () => {
  const h = happy(); h.ctx.cast = { result: 'KO', digest: DIGEST };
  const r = await evaluate(h.ctx);
  assert.equal(r.decision, 'DENY'); assert.deepEqual(codes(r), ['CAST_KO']);
});
test('CAST assente o riferito ad altro digest -> DENY', async () => {
  const a = happy(); a.ctx.cast = null;
  assert.deepEqual(codes(await evaluate(a.ctx)), ['CAST_MISSING']);
  const b = happy(); b.ctx.cast = { result: 'OK', digest: 'sha256:other' };
  assert.deepEqual(codes(await evaluate(b.ctx)), ['CAST_DIGEST_MISMATCH']);
});

// --- T11
test('T11 autorizzazione funzionale aperta -> WAIT', async () => {
  const h = happy(); h.tasks.auth.state = TASK_STATE.Open;
  const r = await evaluate(h.ctx);
  assert.equal(r.decision, 'WAIT'); assert.deepEqual(codes(r), ['CTASK_OPEN']);
});
test('T11 autorizzazione annullata, esito negativo o assente -> DENY', async () => {
  const a = happy(); a.tasks.auth.state = TASK_STATE.Canceled;
  assert.deepEqual(codes(await evaluate(a.ctx)), ['CTASK_CANCELED']);
  const b = happy(); b.tasks.auth.close_code = 'unsuccessful';
  assert.deepEqual(codes(await evaluate(b.ctx)), ['CTASK_NOT_SUCCESSFUL']);
  const c = happy(); c.db.tasks[c.chg.sys_id] = [c.tasks.dev];
  assert.deepEqual(codes(await evaluate(c.ctx)), ['CTASK_MISSING']);
});
test('T11 attesa: WAIT poi ALLOW quando il CTASK si chiude', async () => {
  const h = happy(); h.tasks.auth.state = TASK_STATE.Open;
  let t = 0; let calls = 0;
  const res = await evaluateWithWait(() => { calls += 1; if (calls === 3) h.tasks.auth.state = TASK_STATE.Closed; return evaluate(h.ctx); },
    { timeoutMs: 100000, pollMs: 15000, sleep: async (ms) => { t += ms; }, clock: () => t });
  assert.equal(res.decision, 'ALLOW'); assert.equal(calls, 3);
});
test('T11 attesa: timeout -> DENY esplicito', async () => {
  const h = happy(); h.tasks.auth.state = TASK_STATE.Open;
  let t = 0;
  const res = await evaluateWithWait(() => evaluate(h.ctx), { timeoutMs: 60000, pollMs: 15000, sleep: async (ms) => { t += ms; }, clock: () => t });
  assert.equal(res.decision, 'DENY'); assert.equal(res.timedOut, true);
  assert.ok(codes(res).includes('WAIT_TIMEOUT'));
});
test('Collaudo TEST aperto: TEST ALLOW (non richiesto), PROD WAIT', async () => {
  const t = happy('test'); t.tasks.collaudo.state = TASK_STATE.Open;
  assert.equal((await evaluate(t.ctx)).decision, 'ALLOW');
  const p = happy('prod'); p.tasks.collaudo.state = TASK_STATE.Open;
  const r = await evaluate(p.ctx);
  assert.equal(r.decision, 'WAIT'); assert.deepEqual(codes(r), ['CTASK_OPEN']);
});
test('CTASK di tipo planning (governance GitHub) ignorati dal gate', async () => {
  const h = happy(); h.db.tasks[h.chg.sys_id].push({ sys_id: 'x', number: 'CTASK9', change_task_type: 'planning', state: TASK_STATE.Open, close_code: '' });
  assert.equal((await evaluate(h.ctx)).decision, 'ALLOW');
});

// --- T12
test('T12 due CHG, una non autorizzata -> DENY solo per quella', async () => {
  const a = makeChange(1); const b = makeChange(2, { approval: 'requested', state: STATE.Assess });
  const ta = makeTasks(); const tb = makeTasks();
  const db = { changes: { [a.number]: [a], [b.number]: [b] }, tasks: { [a.sys_id]: [ta.auth, ta.collaudo], [b.sys_id]: [tb.auth, tb.collaudo] } };
  const h = happy('prod');
  const r = await evaluate({ ...h.ctx, manifest: manifestFor([a, b]), reader: fakeReader(db), detectedChangeNumbers: [a.number, b.number] });
  assert.equal(r.decision, 'DENY');
  assert.deepEqual(r.reasons.map((x) => [x.change, x.code]), [[b.number, 'CHG_NOT_APPROVED']]);
});

// --- T13
test('T13 digest PROD diverso da TEST -> DENY', async () => {
  const h = happy('prod'); h.ctx.testEvidence = { digest: 'sha256:other', deploy_status: 'success', cast_result: 'OK' };
  const r = await evaluate(h.ctx);
  assert.equal(r.decision, 'DENY'); assert.deepEqual(codes(r), ['TEST_DIGEST_MISMATCH']);
});
test('PROD senza evidenza TEST, TEST non deployato, CAST non OK, run non valida -> DENY', async () => {
  const a = happy('prod'); a.ctx.testEvidence = null;
  assert.deepEqual(codes(await evaluate(a.ctx)), ['TEST_EVIDENCE_MISSING']);
  const b = happy('prod'); b.ctx.testEvidence.deploy_status = 'failure';
  assert.deepEqual(codes(await evaluate(b.ctx)), ['TEST_NOT_DEPLOYED']);
  const c = happy('prod'); c.ctx.testEvidence.cast_result = 'KO';
  assert.deepEqual(codes(await evaluate(c.ctx)), ['TEST_CAST_NOT_OK']);
  const d = happy('prod'); d.ctx.testRun = { conclusion: 'success', path: '.github/workflows/altro.yml' };
  assert.deepEqual(codes(await evaluate(d.ctx)), ['TEST_RUN_NOT_VALID']);
  const e = happy('prod'); e.ctx.testRun = { ...e.ctx.testRun, head_branch: 'feature/x' };
  assert.deepEqual(codes(await evaluate(e.ctx)), ['TEST_RUN_NOT_VALID']);
});

// --- T14 (fail closed)
test('T14 ServiceNow non raggiungibile -> UNAVAILABLE (mai ALLOW)', async () => {
  const h = happy(); h.db.unavailable = true;
  const r = await evaluate(h.ctx);
  assert.equal(r.decision, 'UNAVAILABLE'); assert.deepEqual(codes(r), ['SN_UNAVAILABLE']);
});
test('T14 finestra scaduta -> DENY; non ancora aperta -> WAIT', async () => {
  const a = happy(); a.chg.start_date = '2026-12-01 08:00:00'; a.chg.end_date = '2026-12-01 09:00:00';
  assert.deepEqual(codes(await evaluate(a.ctx)), ['WINDOW_EXPIRED']);
  const b = happy(); b.chg.start_date = '2026-12-03 08:00:00'; b.chg.end_date = '2026-12-03 09:00:00';
  const r = await evaluate(b.ctx);
  assert.equal(r.decision, 'WAIT'); assert.deepEqual(codes(r), ['WINDOW_NOT_OPEN']);
  const c = happy(); c.chg.start_date = '2026-12-01 08:00:00'; c.chg.end_date = '';
  assert.deepEqual(codes(await evaluate(c.ctx)), ['WINDOW_INVALID']);
});
test('Dato mancante o choice non risolvibili -> DENY', async () => {
  const a = happy(); delete a.chg.approval;
  assert.deepEqual(codes(await evaluate(a.ctx)), ['FIELD_MISSING']);
  const b = happy(); b.db.noChoices = true;
  assert.deepEqual(codes(await evaluate(b.ctx)), ['STATE_CHOICE_MISSING']);
});

// --- Manifest, digest, riferimenti ambigui, completezza
test('Manifest assente o incompleto -> DENY', async () => {
  const a = happy(); a.ctx.manifest = null;
  assert.deepEqual(codes(await evaluate(a.ctx)), ['MANIFEST_MISSING']);
  const b = happy(); delete b.ctx.manifest.artifact_digest;
  assert.ok(codes(await evaluate(b.ctx)).includes('MANIFEST_INVALID'));
  const c = happy(); c.ctx.manifest.change_ids = [];
  assert.ok(codes(await evaluate(c.ctx)).includes('MANIFEST_INVALID'));
  const d = happy(); d.ctx.manifest.change_ids = [{ number: 'CHG1', sys_id: '' }];
  assert.ok(codes(await evaluate(d.ctx)).includes('MANIFEST_INVALID'));
});
test('Digest artefatto diverso dal manifest -> DENY', async () => {
  const h = happy(); h.ctx.artifactDigest = 'sha256:tampered';
  assert.ok(codes(await evaluate(h.ctx)).includes('DIGEST_MISMATCH'));
  const m = happy(); m.ctx.artifactDigest = null;
  assert.ok(codes(await evaluate(m.ctx)).includes('DIGEST_MISMATCH'));
});
test('Numero CHG ambiguo (duplicato su istanza) -> DENY', async () => {
  const h = happy(); h.db.changes[h.chg.number].push({ ...h.chg, sys_id: 'f'.repeat(32) });
  assert.deepEqual(codes(await evaluate(h.ctx)), ['CHG_AMBIGUOUS']);
});
test('CHG inesistente o sys_id diverso dal manifest -> DENY', async () => {
  const a = happy(); a.db.changes = {};
  assert.deepEqual(codes(await evaluate(a.ctx)), ['CHG_NOT_FOUND']);
  const b = happy(); b.ctx.manifest.change_ids[0].sys_id = 'e'.repeat(32);
  assert.deepEqual(codes(await evaluate(b.ctx)), ['CHG_SYSID_MISMATCH']);
});
test('T22 CHG nei commit ma non nel manifest -> DENY', async () => {
  const h = happy(); h.ctx.detectedChangeNumbers = [h.chg.number, 'CHG0030099'];
  const r = await evaluate(h.ctx);
  assert.equal(r.decision, 'DENY'); assert.deepEqual(codes(r), ['UNDECLARED_CHANGE']);
});
test('Ambiente non valido -> DENY', async () => {
  const h = happy(); h.ctx.env = 'dev';
  assert.deepEqual(codes(await evaluate(h.ctx)), ['CONFIG_INVALID']);
});
test('Errore imprevisto del reader -> DENY (mai ALLOW)', async () => {
  const h = happy(); h.ctx.reader = { getChoices: async () => { throw new Error('boom'); } };
  const r = await evaluate(h.ctx);
  assert.equal(r.decision, 'DENY'); assert.deepEqual(codes(r), ['GATE_ERROR']);
});
test('Gli stati sono risolti dalle choice, non da valori fissi', async () => {
  // Choice con valori diversi: la CHG in "Implement" (valore 7) passa solo se la mappa e' quella dell'istanza.
  const h = happy();
  const custom = { 'New': '1', Implement: '7', Canceled: '9', Review: '8', Closed: '10' };
  h.ctx.reader = { ...fakeReader(h.db), getChoices: async (t) => (t === 'change_request' ? custom : { Closed: '3', Canceled: '4' }) };
  h.chg.state = '7';
  assert.equal((await evaluate(h.ctx)).decision, 'ALLOW');
  h.chg.state = STATE.Implement; // '-1' non e' piu' Implement
  assert.equal((await evaluate(h.ctx)).decision, 'WAIT');
});
