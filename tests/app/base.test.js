const test = require('node:test');
const assert = require('node:assert');
const { somma, moltiplica } = require('../../index.js');

test('operazioni di base', () => {
  assert.strictEqual(somma(1, 2), 3);
  assert.strictEqual(moltiplica(2, 3), 6);
});
