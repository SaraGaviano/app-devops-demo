const assert = require('assert');
const { somma, moltiplica } = require('./index.js');

assert.strictEqual(somma(2, 3), 5);
assert.strictEqual(somma(-1, 1), 0);
assert.strictEqual(moltiplica(3, 4), 12);
assert.strictEqual(moltiplica(-2, 5), -10);
console.log('Test OK');
