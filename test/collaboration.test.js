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
const REPO = 'https://github.com/example/demo';
const unknown = { result: 'unknown', commit: null, evidence: null };
const passed = (commit) => ({ result: 'passed', commit, evidence: `${REPO}/actions/runs/1` });
const approval = { role: 'owner', evidence: `${REPO}/issues/1#issuecomment-1`, specVersion: 1 };
const merge = { role: 'owner', evidence: `${REPO}/pull/1`, commit: COMMIT_B };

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
    review: { result: 'changes_requested', commit: COMMIT_A, evidence: `${REPO}/pull/1#issuecomment-2` },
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
    assert.throws(() => saveLatest(dir, history), /磁碟上已有 2 版/);
    assert.deepEqual(loadHistory(dir, 'DEMO-999'), history);
  });
});

test('存檔：與磁碟紀錄不一致、過期或跳版時拒絕，且不增加檔案', () => {
  withTempDir((dir) => {
    const files = () => fs.readdirSync(path.join(dir, 'DEMO-999'));
    const next = { status: 'awaiting_approval' };
    const v2 = appendVersion([first], next);

    // 磁碟上沒有 v1 時，不能直接存 v2，也不留下空資料夾
    assert.throws(() => saveLatest(dir, v2), /磁碟上已有 0 版/);
    assert.deepEqual(fs.readdirSync(dir), []);

    saveLatest(dir, [first]);

    // 改寫 v1 並重算指紋
    const forged = appendVersion([{ ...first, summary: '改寫過的 v1' }], next);
    assert.throws(() => saveLatest(dir, forged), /v1 與磁碟上的紀錄不一致/);
    // 跳過 v2 直接存 v3
    assert.throws(() => saveLatest(dir, appendVersion(v2, { nextStep: '補充' })), /磁碟上已有 1 版/);
    assert.deepEqual(files(), ['v1.json']);

    // 另一方已先存入 v2，手上的 v2 就過期了
    saveLatest(dir, v2);
    const stale = appendVersion([first], { ...next, nextStep: '另一份 v2' });
    assert.throws(() => saveLatest(dir, stale), /磁碟上已有 2 版/);
    assert.deepEqual(files(), ['v1.json', 'v2.json']);
    assert.deepEqual(loadHistory(dir, 'DEMO-999'), v2);
  });
});

test('存檔：磁碟紀錄本身缺版時拒絕寫入', () => {
  withTempDir((dir) => {
    const v2 = appendVersion([first], { status: 'awaiting_approval' });
    saveLatest(dir, [first]);
    saveLatest(dir, v2);
    fs.rmSync(path.join(dir, 'DEMO-999', 'v1.json'));
    assert.throws(() => saveLatest(dir, appendVersion(v2, { nextStep: '補充' })), /缺少 v1\.json/);
    assert.deepEqual(fs.readdirSync(path.join(dir, 'DEMO-999')), ['v2.json']);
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

test('規格：核准後改寫 summary 不能沿用舊核准', () => {
  for (const status of ['approved', 'in_progress', 'in_review', 'awaiting_merge']) {
    const history = historyAt(status);
    assert.throws(() => appendVersion(history, { summary: '改過的規格' }), /必須提升規格版本/);
    assert.throws(
      () => appendVersion(history, { summary: '改過的規格', status: 'awaiting_approval', approval: null }),
      /必須提升規格版本/,
    );
  }
});

test('規格：改版須先退回等待核准，並取得新的核准', () => {
  const change = { summary: '改過的規格', specVersion: 2 };
  const newApproval = { ...approval, specVersion: 2, evidence: `${REPO}/issues/1#issuecomment-9` };
  // 不能在同一版同時改規格並核准
  assert.throws(
    () => appendVersion(historyAt('awaiting_approval'), { ...change, status: 'approved', approval: newApproval }),
    /規格改版後必須退回/,
  );

  const revised = appendVersion(historyAt('in_progress'), {
    ...change,
    status: 'awaiting_approval',
    approval: null,
  });
  assert.throws(
    () => appendVersion(revised, { status: 'approved', approval: { ...approval, specVersion: 2 } }),
    /不得沿用舊規格的核准證據/,
  );
  assert.equal(
    appendVersion(revised, { status: 'approved', approval: newApproval }).at(-1).status,
    'approved',
  );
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

test('執行：模擬與實際不能中途切換', () => {
  for (const status of ['planned', 'in_progress', 'awaiting_merge']) {
    const history = historyAt(status, { execution: 'simulated' });
    assert.throws(() => appendVersion(history, { execution: 'actual' }), /不得切換/);
  }
  assert.throws(
    () =>
      appendVersion(historyAt('awaiting_merge', { execution: 'simulated' }), {
        execution: 'actual',
        status: 'done',
        merge,
      }),
    /不得切換/,
  );
  assert.throws(() => appendVersion(historyAt('planned'), { execution: 'simulated' }), /不得切換/);
});

test('執行：實際紀錄的證據必須是可核對的 GitHub 連結', () => {
  const evidence = '我確定已經完成';
  assert.throws(
    () =>
      appendVersion(historyAt('awaiting_approval'), {
        status: 'approved',
        approval: { ...approval, evidence },
      }),
    /GitHub 連結/,
  );
  assert.throws(
    () => appendVersion(historyAt('in_review'), { tests: { ...passed(COMMIT_A), evidence } }),
    /GitHub 連結/,
  );
  assert.throws(
    () => appendVersion(historyAt('awaiting_merge'), { status: 'done', merge: { ...merge, evidence } }),
    /GitHub 連結/,
  );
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
  assert.match(ok.stdout, /未經程式驗證/);
  assert.equal(run('DEMO-404').status, 1);
  assert.equal(run().status, 1);
});
