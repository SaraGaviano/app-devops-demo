const assert = require('assert');
const { somma, moltiplica, dividi } = require('./index.js');

assert.strictEqual(somma(2, 3), 5);
assert.strictEqual(somma(-1, 1), 0);
assert.strictEqual(moltiplica(3, 4), 12);
assert.strictEqual(moltiplica(-2, 5), -10);
assert.strictEqual(dividi(12, 4), 3);
assert.throws(() => dividi(1, 0), RangeError);
console.log('Test OK');
