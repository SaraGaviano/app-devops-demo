function modulo(a, b) {
  if (b === 0) {
    throw new RangeError('Modulo per zero');
  }
  return a % b;
}

module.exports = { modulo };
