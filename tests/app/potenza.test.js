const test = require('node:test');
const assert = require('node:assert');
const { potenza } = require('../../src/potenza.js');

test('potenza', () => {
  assert.strictEqual(potenza(2, 10), 1024);
  assert.strictEqual(potenza(5, 0), 1);
});
