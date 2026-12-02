'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { prepare } = require('../../scripts/demo/prepare-next-run');

const reader = (db) => ({ findChangesByNumber: async (n) => db[n] || [] });

test('prepare: CHG univoca -> manifest con numero e sys_id', async () => {
  const r = await prepare({ numbers: ['CHG0030040'], features: ['70'], reader: reader({ CHG0030040: [{ sys_id: 'a'.repeat(32), state_label: 'New', approval: 'not requested' }] }) });
  assert.deepEqual(r.change_ids, [{ number: 'CHG0030040', sys_id: 'a'.repeat(32) }]);
  assert.deepEqual(r.feature_ids, ['70']);
});
test('prepare: numero duplicato, inesistente o non valido -> errore', async () => {
  await assert.rejects(prepare({ numbers: ['CHG0030028'], reader: reader({ CHG0030028: [{ sys_id: 'a' }, { sys_id: 'b' }] }) }), /duplicato/);
  await assert.rejects(prepare({ numbers: ['CHG0030099'], reader: reader({}) }), /non trovata/);
  await assert.rejects(prepare({ numbers: ['CHG1'], reader: reader({}) }), /non valido/);
});
