'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildManifest, sha256File } = require('../../scripts/release/make-manifest');
const { castEvidence } = require('../../scripts/release/cast-sim');
const { extractChangeNumbers } = require('../../scripts/gate/completeness');
const { buildNote, writeEvidence } = require('../../scripts/gate/write-evidence');

const declared = { feature_ids: ['56'], change_ids: [{ number: 'CHG0030032', sys_id: 'a'.repeat(32) }] };

test('manifest: campi del manifest logico §9.4 e digest', () => {
  const m = buildManifest({ declared, digest: `sha256:${'b'.repeat(64)}`, version: '1.7.0', buildId: 42, now: new Date('2026-12-01T10:00:00Z') });
  assert.deepEqual(Object.keys(m).sort(), ['artifact_digest', 'build_id', 'change_ids', 'created_at', 'feature_ids', 'package_id', 'source_sha', 'test_evidence_refs', 'version']);
  assert.equal(m.build_id, '42'); assert.match(m.package_id, /^pkg-1\.7\.0-b{12}$/);
});
test('manifest: senza CHG dichiarate -> errore', () => {
  assert.throws(() => buildManifest({ declared: { change_ids: [] }, digest: 'sha256:x', version: '1', buildId: 1 }), /change_ids/);
});
test('digest dipende dal contenuto', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dg-'));
  const f = path.join(d, 'a'); fs.writeFileSync(f, 'uno'); const h1 = sha256File(f);
  fs.writeFileSync(f, 'due'); assert.notEqual(h1, sha256File(f)); assert.match(h1, /^sha256:[0-9a-f]{64}$/);
});
test('CAST simulato: solo OK|KO', () => {
  assert.equal(castEvidence({ result: 'KO', digest: 'sha256:x' }).result, 'KO');
  assert.throws(() => castEvidence({ result: 'ok', digest: 'sha256:x' }), /non valido/);
  assert.throws(() => castEvidence({ result: 'OK' }), /digest/);
});
test('completezza: estrae CHG da messaggi e nomi di branch', () => {
  const log = 'Merge pull request #3 from SaraGaviano/feature/CHG0030032\nfix CHG0030032 e CHG0030040\nCHG12';
  assert.deepEqual(extractChangeNumbers(log), ['CHG0030032', 'CHG0030040']);
});
test('evidenze: nota senza segreti e PATCH solo su work_notes', async () => {
  const gate = { decision: 'DENY', package_id: 'pkg-1', artifact_digest: 'sha256:x', reasons: [{ decision: 'DENY', code: 'CAST_KO', message: 'CAST KO' }], run_url: 'https://github.com/o/r/actions/runs/1' };
  const note = buildNote({ gate, environment: 'test' });
  assert.match(note, /Gate: DENY/); assert.match(note, /CAST_KO/);
  const calls = [];
  await writeEvidence({ instanceUrl: 'https://demo.example.com', user: 'ev', password: 'pw', manifest: declared, note,
    fetchImpl: async (url, opt) => { calls.push({ url, opt }); return { ok: true, status: 200 }; } });
  assert.equal(calls.length, 1); assert.equal(calls[0].opt.method, 'PATCH');
  assert.deepEqual(Object.keys(JSON.parse(calls[0].opt.body)), ['work_notes']);
});
test('evidenze: la nota riporta lo stato del deploy dal file test-evidence (deploy_status)', () => {
  const gate = { decision: 'ALLOW', reasons: [] };
  const note = buildNote({ gate, deploy: { deploy_status: 'success', finished_at: '2026-12-02T15:16:20Z' }, environment: 'test' });
  assert.match(note, /Deploy test: success \(2026-12-02T15:16:20Z\)/);
  assert.doesNotMatch(note, /undefined/);
});
test('evidenze: timeout e errore di rete diventano un errore esplicito, senza restare appesi', async () => {
  // Il timer di AbortSignal.timeout non tiene vivo il processo (Node 22): un timer vero evita che il test venga annullato.
  const hang = (url, opt) => new Promise((_, rej) => {
    const keepAlive = setTimeout(() => {}, 2000);
    opt.signal.addEventListener('abort', () => { clearTimeout(keepAlive); rej(Object.assign(new Error('t'), { name: 'TimeoutError' })); });
  });
  await assert.rejects(writeEvidence({ instanceUrl: 'https://x', user: 'u', password: 'p', manifest: declared, note: 'n', fetchImpl: hang, timeoutMs: 20 }), /CHG0030032: timeout/);
  await assert.rejects(writeEvidence({ instanceUrl: 'https://x', user: 'u', password: 'p', manifest: declared, note: 'n', fetchImpl: async () => { throw new Error('ECONNRESET'); } }), /errore di rete/);
});
test('manifest: registra il commit sorgente (source_sha)', () => {
  const m = buildManifest({ declared, digest: `sha256:${'b'.repeat(64)}`, version: '1.7.0', buildId: 42, sourceSha: 'abc123' });
  assert.equal(m.source_sha, 'abc123');
});
test('evidenze: errore HTTP -> eccezione; credenziali mancanti -> eccezione', async () => {
  await assert.rejects(writeEvidence({ instanceUrl: 'https://x', user: 'u', password: 'p', manifest: declared, note: 'n', fetchImpl: async () => ({ ok: false, status: 403 }) }), /CHG0030032: HTTP 403/);
  await assert.rejects(writeEvidence({ instanceUrl: 'https://x', user: '', password: '', manifest: declared, note: 'n' }), /credenziali/);
});

test('evidenze: filtro --only scrive solo sulla CHG indicata', async () => {
  const m = { change_ids: [{ number: 'CHG0030032', sys_id: 'a'.repeat(32) }, { number: 'CHG0030040', sys_id: 'b'.repeat(32) }] };
  const urls = [];
  await writeEvidence({ instanceUrl: 'https://x', user: 'u', password: 'p', manifest: m, note: 'n', only: 'CHG0030040', fetchImpl: async (u) => { urls.push(u); return { ok: true, status: 200 }; } });
  assert.equal(urls.length, 1); assert.match(urls[0], /b{32}/);
});
test('build-note: JSON con la sola work_notes, senza segreti', () => {
  const { detailsFor } = require('../../scripts/gate/build-note');
  const d = JSON.parse(detailsFor({ environment: 'test', gate: { decision: 'ALLOW', reasons: [], package_id: 'pkg-1' }, deploy: { deploy_status: 'success' } }));
  assert.deepEqual(Object.keys(d), ['work_notes']); assert.match(d.work_notes, /Gate: ALLOW/); assert.match(d.work_notes, /Deploy test: success/);
});

test('build-note: il campo di rilascio compare solo con PROD, gate ALLOW e deploy riuscito', () => {
  const { detailsFor } = require('../../scripts/gate/build-note');
  const gate = { decision: 'ALLOW', reasons: [], package_id: 'pkg-1.11.0', run_url: 'https://github.com/o/r/actions/runs/9' };
  const ok = JSON.parse(detailsFor({ environment: 'prod', gate, deploy: { deploy_status: 'success', finished_at: '2026-12-02T17:11:10Z' } }));
  assert.equal(ok.x_snc_chg_demo_prod_release, '2026-12-02T17:11:10Z | pkg-1.11.0 | https://github.com/o/r/actions/runs/9');
  const test_ = JSON.parse(detailsFor({ environment: 'test', gate, deploy: { deploy_status: 'success' } }));
  assert.equal(test_.x_snc_chg_demo_prod_release, undefined);
  const denied = JSON.parse(detailsFor({ environment: 'prod', gate: { ...gate, decision: 'DENY' }, deploy: null }));
  assert.equal(denied.x_snc_chg_demo_prod_release, undefined);
  const failed = JSON.parse(detailsFor({ environment: 'prod', gate, deploy: { deploy_status: 'failure' } }));
  assert.equal(failed.x_snc_chg_demo_prod_release, undefined);
});
