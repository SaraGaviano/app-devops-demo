'use strict';
// Fixture sintetiche: choice come sull'istanza (verificate in F4.0), record inventati.
const { SnUnavailableError } = require('../../scripts/gate/evaluate');

const STATE = { New: '-5', Assess: '-4', Authorize: '-3', Scheduled: '-2', Implement: '-1', Review: '0', Closed: '3', Canceled: '4' };
const TASK_STATE = { Pending: '-5', Open: '1', 'In Progress': '2', Closed: '3', Canceled: '4' };
const DIGEST = `sha256:${'a'.repeat(64)}`;

function sid(n) { return String(n).padStart(32, '0'); }

function makeChange(n, over = {}) {
  return { sys_id: sid(n), number: `CHG003${String(n).padStart(4, '0')}`, state: STATE.Implement, approval: 'approved', type: 'normal', start_date: '', end_date: '', ...over };
}
function makeTasks(over = {}) {
  const auth = { sys_id: sid(91), number: 'CTASK1', change_task_type: 'review', state: TASK_STATE.Closed, close_code: 'successful' };
  const collaudo = { sys_id: sid(92), number: 'CTASK2', change_task_type: 'testing', state: TASK_STATE.Closed, close_code: 'successful' };
  const dev = { sys_id: sid(93), number: 'CTASK3', change_task_type: 'implementation', state: TASK_STATE.Open, close_code: '' };
  return { auth: { ...auth, ...(over.auth || {}) }, collaudo: { ...collaudo, ...(over.collaudo || {}) }, dev, extra: over.extra || [] };
}

// db: { changes: {numero: [record,...]}, tasks: {sys_id: [task,...]}, unavailable: bool, choices: {...} }
function fakeReader(db) {
  return {
    async findChangesByNumber(number) { if (db.unavailable) throw new SnUnavailableError('timeout'); return db.changes[number] || []; },
    async findChangeTasks(sysId) { if (db.unavailable) throw new SnUnavailableError('timeout'); return db.tasks[sysId] || []; },
    async getChoices(table) {
      if (db.unavailable) throw new SnUnavailableError('timeout');
      if (db.noChoices) return {};
      return table === 'change_request' ? STATE : TASK_STATE;
    },
  };
}

function manifestFor(changes, over = {}) {
  return {
    package_id: 'pkg-1', version: '1.1.0', artifact_digest: DIGEST, build_id: '1',
    change_ids: changes.map((c) => ({ number: c.number, sys_id: c.sys_id })), ...over,
  };
}

// Scenario "tutto a posto" per un solo CHG
function happy(env = 'test') {
  const chg = makeChange(1);
  const t = makeTasks();
  const db = { changes: { [chg.number]: [chg] }, tasks: { [chg.sys_id]: [t.auth, t.collaudo, t.dev] } };
  return {
    db, chg, tasks: t,
    ctx: {
      env, manifest: manifestFor([chg]), artifactDigest: DIGEST, reader: fakeReader(db), now: Date.parse('2026-12-02T10:00:00Z'),
      cast: { result: 'OK', digest: DIGEST },
      testEvidence: { digest: DIGEST, deploy_status: 'success', cast_result: 'OK' },
      testRun: { conclusion: 'success', path: '.github/workflows/release-test.yml', head_branch: 'main' },
      detectedChangeNumbers: [chg.number],
    },
  };
}

module.exports = { STATE, TASK_STATE, DIGEST, sid, makeChange, makeTasks, fakeReader, manifestFor, happy };
