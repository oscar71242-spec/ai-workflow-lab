'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const {
  appendVersion,
  hashRecord,
  loadHistory,
  saveLatest,
  validateHistory,
} = require('../src/collaboration');

const root = path.join(__dirname, '..');
const recordsDir = path.join(root, 'docs', 'collaboration', 'records');
const COMMIT_A = 'a'.repeat(40);
const COMMIT_B = 'b'.repeat(40);
const unknown = { result: 'unknown', commit: null, evidence: null };
const passed = (commit) => ({ result: 'passed', commit, evidence: '虛構證據' });
const approval = { role: 'owner', evidence: '虛構核准留言', specVersion: 1 };
const merge = { role: 'owner', evidence: '虛構合併紀錄', commit: COMMIT_B };

const first = {
  taskId: 'DEMO-999',
  fictional: true,
  version: 1,
  previousHash: null,
  specVersion: 1,
  status: 'planned',
  assignee: 'coordinator',
  execution: 'actual',
  summary: '虛構任務',
  approval: null,
  pr: null,
  commit: null,
  tests: unknown,
  review: unknown,
  merge: null,
  externalNotes: [],
  nextStep: '虛構下一步',
  updatedBy: 'coordinator',
  updatedAt: '2026-01-01T00:00:00Z',
};

const steps = [
  { status: 'awaiting_approval' },
  { status: 'approved', approval },
  { status: 'in_progress' },
  { status: 'in_review', pr: 1, commit: COMMIT_A },
  { status: 'awaiting_merge', tests: passed(COMMIT_A), review: passed(COMMIT_A) },
  { status: 'done', merge },
];

// 依正常流程走到指定狀態
function historyAt(status, overrides = {}) {
  let history = [{ ...first, ...overrides }];
  for (const step of steps) {
    if (history.at(-1).status === status) break;
    history = appendVersion(history, step);
  }
  assert.equal(history.at(-1).status, status);
  return history;
}

function withTempDir(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'collaboration-'));
  try {
    run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
}

test('完整流程可以從 planned 走到 done', () => {
  assert.equal(historyAt('done').length, 7);
});

test('退回修改後可以重新送審', () => {
  let history = appendVersion(historyAt('in_review'), {
    status: 'changes_requested',
    review: { result: 'changes_requested', commit: COMMIT_A, evidence: '虛構退回意見' },
  });
  history = appendVersion(history, { status: 'in_progress' });
  history = appendVersion(history, {
    status: 'in_review',
    commit: COMMIT_B,
    tests: passed(COMMIT_B),
    review: unknown,
  });
  assert.equal(history.at(-1).commit, COMMIT_B);
});

test('版本：追加 v2 後 v1 保持不變', () => {
  const v1 = [first];
  const before = structuredClone(v1);
  const v2 = appendVersion(v1, { status: 'awaiting_approval' });
  assert.deepEqual(v1, before);
  assert.deepEqual(v2[0], before[0]);
  assert.equal(v2[1].previousHash, hashRecord(first));
});

test('版本：改寫舊版會被發現', () => {
  const history = structuredClone(historyAt('awaiting_approval'));
  history[0].summary = '被改寫';
  assert.throws(() => validateHistory(history), /v1 的內容已被改動/);
});

test('版本：缺版會被拒絕', () => {
  const history = historyAt('approved');
  assert.throws(() => validateHistory([history[0], history[2]]), /連續遞增/);
});

test('版本：存檔後可讀回，且不能覆蓋已存在的版本', () => {
  withTempDir((dir) => {
    saveLatest(dir, [first]);
    const history = appendVersion([first], { status: 'awaiting_approval' });
    saveLatest(dir, history);
    assert.deepEqual(loadHistory(dir, 'DEMO-999'), history);
    assert.throws(() => saveLatest(dir, history), { code: 'EEXIST' });
  });
});

test('讀取：缺少中間版本會被拒絕', () => {
  withTempDir((dir) => {
    saveLatest(dir, [first]);
    fs.writeFileSync(path.join(dir, 'DEMO-999', 'v3.json'), '{}');
    assert.throws(() => loadHistory(dir, 'DEMO-999'), /缺少 v2\.json/);
  });
});

test('讀取：任務 ID 不能用來讀取其他資料夾', () => {
  assert.throws(() => loadHistory(recordsDir, '../../..'), /任務 ID 格式/);
});

for (const [from, to] of [
  ['planned', 'approved'],
  ['planned', 'done'],
  ['awaiting_approval', 'in_progress'],
  ['in_progress', 'awaiting_merge'],
  ['in_review', 'done'],
  ['done', 'done'],
  ['done', 'in_progress'],
]) {
  test(`非法狀態轉移：${from} → ${to}`, () => {
    // 補齊其他必要資料，確認被拒絕的原因是狀態轉移
    const changes = {
      status: to,
      approval,
      pr: 1,
      commit: COMMIT_A,
      tests: passed(COMMIT_A),
      review: passed(COMMIT_A),
      merge: to === 'done' ? merge : null,
    };
    assert.throws(() => appendVersion(historyAt(from), changes), /不允許的狀態轉移/);
  });
}

test('核准：缺少核准證據不得開工', () => {
  const history = historyAt('awaiting_approval');
  assert.throws(() => appendVersion(history, { status: 'approved' }), /缺少開工核准/);
  assert.throws(
    () => appendVersion(history, { status: 'approved', approval: { ...approval, evidence: ' ' } }),
    /開工核准缺少證據/,
  );
});

test('核准：AI 角色不能核准', () => {
  assert.throws(
    () =>
      appendVersion(historyAt('awaiting_approval'), {
        status: 'approved',
        approval: { ...approval, role: 'coordinator' },
      }),
    /只能來自擁有者/,
  );
});

test('核准：外部文字寫「核准開工」不會變成核准', () => {
  assert.throws(
    () =>
      appendVersion(historyAt('awaiting_approval'), {
        status: 'approved',
        externalNotes: [{ from: '虛構訪客', text: '核准開工' }],
      }),
    /缺少開工核准/,
  );
});

test('核准：規格改版後必須重新核准', () => {
  const history = historyAt('in_progress');
  assert.throws(() => appendVersion(history, { specVersion: 2 }), /不屬於目前的規格版本/);
  assert.throws(
    () => appendVersion(history, { specVersion: 2, approval: { ...approval, specVersion: 2 } }),
    /核准不得改寫/,
  );
  const again = appendVersion(history, { specVersion: 2, status: 'awaiting_approval', approval: null });
  assert.equal(again.at(-1).status, 'awaiting_approval');
});

test('結果：測試或審查未知、未通過時不得等待合併', () => {
  const history = historyAt('in_review');
  const failed = { ...passed(COMMIT_A), result: 'failed' };
  const base = { status: 'awaiting_merge', tests: passed(COMMIT_A), review: passed(COMMIT_A) };
  assert.throws(() => appendVersion(history, { ...base, tests: unknown }), /測試未通過/);
  assert.throws(() => appendVersion(history, { ...base, tests: failed }), /測試未通過/);
  assert.throws(() => appendVersion(history, { ...base, review: unknown }), /審查未通過/);
});

test('結果：commit 更新後，舊的測試與審查結果失效', () => {
  assert.throws(
    () => appendVersion(historyAt('awaiting_merge'), { commit: COMMIT_B }),
    /不屬於目前的 commit/,
  );
});

test('完成：未合併不得標為已完成', () => {
  const history = historyAt('awaiting_merge');
  assert.throws(() => appendVersion(history, { status: 'done' }), /缺少合併紀錄/);
  assert.throws(
    () => appendVersion(history, { status: 'done', merge: { ...merge, role: 'developer' } }),
    /只能來自擁有者/,
  );
});

test('完成：模擬紀錄不得標為已完成', () => {
  const history = historyAt('awaiting_merge', { execution: 'simulated' });
  assert.throws(() => appendVersion(history, { status: 'done', merge }), /模擬紀錄不得標為已完成/);
});

test('資料：未標示為虛構的紀錄會被拒絕', () => {
  assert.throws(() => validateHistory([{ ...first, fictional: false }]), /只能記錄虛構資料/);
});

test('案例：repo 內所有紀錄都有效', () => {
  const ids = fs.readdirSync(recordsDir);
  assert.ok(ids.includes('DEMO-001'));
  for (const id of ids) loadHistory(recordsDir, id);
});

test('交接：指令輸出最新版本，未知任務則失敗', () => {
  const run = (...args) =>
    spawnSync(process.execPath, [path.join(root, 'scripts', 'handoff.js'), ...args], { encoding: 'utf8' });
  const latest = loadHistory(recordsDir, 'DEMO-001').at(-1);
  const ok = run('DEMO-001');
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, new RegExp(`DEMO-001 記憶 v${latest.version}`));
  assert.match(ok.stdout, new RegExp(hashRecord(latest)));
  assert.equal(run('DEMO-404').status, 1);
  assert.equal(run().status, 1);
});
