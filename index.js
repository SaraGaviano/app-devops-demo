function somma(a, b) {
  return a + b;
}

function moltiplica(a, b) {
  return a * b;
}

function dividi(a, b) {
  if (b === 0) {
    throw new RangeError('Divisione per zero');
  }
  return a / b;
}

module.exports = { somma, moltiplica, dividi };
