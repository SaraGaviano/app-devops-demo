'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createReader } = require('../../scripts/gate/servicenow');
const { SnUnavailableError } = require('../../scripts/gate/evaluate');

const base = { instanceUrl: 'https://demo.example.com/', user: 'gate.user', password: 'S3cret!pw', sleep: async () => {}, backoffMs: 1 };
const ok = (result) => ({ ok: true, status: 200, json: async () => ({ result }) });
const status = (s) => ({ ok: false, status: s, json: async () => ({}) });

test('lettura riuscita: URL, query, campi e header Basic', async () => {
  let seen;
  const r = createReader({ ...base, fetchImpl: async (url, opt) => { seen = { url, opt }; return ok([{ sys_id: 'x' }]); } });
  const res = await r.findChangesByNumber('CHG0030032');
  assert.equal(res.length, 1);
  assert.match(seen.url, /^https:\/\/demo\.example\.com\/api\/now\/table\/change_request\?/);
  assert.match(decodeURIComponent(seen.url), /sysparm_query=number=CHG0030032/);
  assert.match(seen.opt.headers.Authorization, /^Basic /);
  assert.equal(seen.opt.method, undefined); // solo GET
});
test('retry su 503 poi successo', async () => {
  let n = 0;
  const r = createReader({ ...base, fetchImpl: async () => { n += 1; return n < 3 ? status(503) : ok([]); } });
  assert.deepEqual(await r.findChangesByNumber('CHG0030032'), []); assert.equal(n, 3);
});
test('retry esauriti (rete giu\') -> SnUnavailableError, senza credenziali nel messaggio', async () => {
  const r = createReader({ ...base, retries: 2, fetchImpl: async () => { throw new Error('ECONNRESET S3cret!pw'); } });
  await assert.rejects(r.findChangesByNumber('CHG0030032'), (e) => {
    assert.ok(e instanceof SnUnavailableError);
    assert.ok(!e.message.includes('S3cret!pw') && !e.message.includes('gate.user'));
    return true;
  });
});
test('401/403 -> SnUnavailableError senza retry', async () => {
  let n = 0;
  const r = createReader({ ...base, fetchImpl: async () => { n += 1; return status(403); } });
  await assert.rejects(r.findChangeTasks('a'.repeat(32)), SnUnavailableError); assert.equal(n, 1);
});
test('risposta non valida -> SnUnavailableError', async () => {
  const r = createReader({ ...base, fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({}) }) });
  await assert.rejects(r.findChangesByNumber('CHG0030032'), SnUnavailableError);
});
test('configurazione incompleta o http -> SnUnavailableError', () => {
  assert.throws(() => createReader({ ...base, password: '' }), SnUnavailableError);
  assert.throws(() => createReader({ ...base, instanceUrl: 'http://x.example.com' }), SnUnavailableError);
});
test('input non validi rifiutati prima della richiesta (no injection nella query)', async () => {
  const r = createReader({ ...base, fetchImpl: async () => { throw new Error('non deve essere chiamato'); } });
  await assert.rejects(r.findChangesByNumber('CHG1^ORnumberLIKE'), /non valido/);
  await assert.rejects(r.findChangeTasks('x^y'), /non valido/);
});
test('display_value=all: valore e etichetta dello stato, campi appiattiti, nessuna lettura di sys_choice', async () => {
  const urls = [];
  const row = { sys_id: { value: 'a'.repeat(32), display_value: 'a'.repeat(32) }, number: { value: 'CHG0030032', display_value: 'CHG0030032' },
    state: { value: '-1', display_value: 'Implement' }, approval: { value: 'approved', display_value: 'Approved' }, type: { value: 'normal', display_value: 'Normal' }, start_date: { value: '', display_value: '' } };
  const r = createReader({ ...base, fetchImpl: async (url) => { urls.push(decodeURIComponent(url)); return ok([row]); } });
  const [c] = await r.findChangesByNumber('CHG0030032');
  assert.equal(c.state, '-1'); assert.equal(c.state_label, 'Implement'); assert.equal(c.approval, 'approved'); assert.equal(c.type, 'normal');
  assert.match(urls[0], /sysparm_display_value=all/);
  assert.ok(urls.every((u) => !u.includes('sys_choice')));
});
