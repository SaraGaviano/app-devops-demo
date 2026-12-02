'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { detectChangeNumbers } = require('../../scripts/gate/completeness');

function repo() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cmp-'));
  const g = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd: d, encoding: 'utf8' });
  g('init', '-q', '-b', 'main');
  const commit = (file, msg) => { fs.mkdirSync(path.dirname(path.join(d, file)), { recursive: true }); fs.appendFileSync(path.join(d, file), 'x\n'); g('add', '-A'); g('commit', '-q', '-m', msg); };
  return { d, g, commit };
}

test('commit che toccano il contenuto del pacchetto con una CHG citata -> rilevata (T22)', () => {
  const { d, g, commit } = repo();
  commit('index.js', 'base'); g('tag', 'prod-1.0.0');
  commit('site/home/index.html', 'Modifica per CHG0030099');
  assert.deepEqual(detectChangeNumbers({ cwd: d }).numbers, ['CHG0030099']);
});
test('commit che toccano solo manifest, docs, script, test o workflow -> ignorati', () => {
  const { d, g, commit } = repo();
  commit('index.js', 'base'); g('tag', 'prod-1.0.0');
  commit('release/manifest.json', 'Ripristino manifest CHG0030032');
  commit('docs/nota.md', 'Nota su CHG0030040');
  commit('scripts/x.js', 'Script CHG0030041');
  commit('tests/x.test.js', 'Test CHG0030042');
  commit('.github/workflows/w.yml', 'Workflow CHG0030043');
  assert.deepEqual(detectChangeNumbers({ cwd: d }).numbers, []);
});
test('branch di merge con CHG nel nome e contenuto cambiato -> rilevata', () => {
  const { d, g, commit } = repo();
  commit('index.js', 'base'); g('tag', 'prod-1.0.0');
  g('checkout', '-q', '-b', 'feature/CHG0030050'); commit('index.js', 'cambio'); g('checkout', '-q', 'main');
  g('merge', '--no-ff', '-q', '-m', 'Merge pull request #1 from SaraGaviano/feature/CHG0030050', 'feature/CHG0030050');
  assert.deepEqual(detectChangeNumbers({ cwd: d }).numbers, ['CHG0030050']);
});
