const test = require('node:test');
const assert = require('node:assert');
const { modulo } = require('../../src/modulo.js');

test('modulo', () => {
  assert.strictEqual(modulo(10, 3), 1);
  assert.throws(() => modulo(1, 0), RangeError);
});
