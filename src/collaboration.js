'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

// 每個狀態可以前往的下一個狀態。除了 done，都可以停在原狀態補充紀錄。
const TRANSITIONS = {
  planned: ['awaiting_approval'],
  awaiting_approval: ['approved'],
  approved: ['in_progress', 'awaiting_approval'],
  in_progress: ['in_review', 'awaiting_approval'],
  in_review: ['changes_requested', 'awaiting_merge', 'awaiting_approval'],
  changes_requested: ['in_progress', 'awaiting_approval'],
  awaiting_merge: ['done', 'changes_requested', 'awaiting_approval'],
  done: [],
};

const BEFORE_APPROVAL = ['planned', 'awaiting_approval'];
const NEEDS_PR = ['in_review', 'changes_requested', 'awaiting_merge', 'done'];
const NEEDS_PASS = ['awaiting_merge', 'done'];
const ROLES = ['owner', 'coordinator', 'developer', 'reviewer'];
const RESULTS = {
  tests: ['unknown', 'passed', 'failed'],
  review: ['unknown', 'passed', 'changes_requested'],
};

const TASK_ID = /^[A-Z]+-\d+$/;
const COMMIT = /^[0-9a-f]{40}$/;
const GITHUB_LINK = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(issues|pull|commit|actions)\/\S+$/;
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

const isText = (value) => typeof value === 'string' && value.trim() !== '';
const isPositiveInteger = (value) => Number.isSafeInteger(value) && value > 0;
const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function hashRecord(record) {
  return crypto.createHash('sha256').update(JSON.stringify(record)).digest('hex');
}

// 只檢查格式，讓人能點開核對；不會連線確認內容是否屬實
function validateEvidence(record, evidence, label) {
  check(isText(evidence), `${label}缺少證據`);
  check(
    record.execution !== 'actual' || GITHUB_LINK.test(evidence),
    `${label}的證據必須是可核對的 GitHub 連結`,
  );
}

function validateOwnerEvidence(record, value, label) {
  check(isObject(value), `缺少${label}`);
  check(value.role === 'owner', `${label}只能來自擁有者`);
  validateEvidence(record, value.evidence, label);
}

function validateResult(record, field) {
  const value = record[field];
  check(isObject(value) && RESULTS[field].includes(value.result), `${field} 結果不正確`);
  if (value.result === 'unknown') {
    check(value.commit === null && value.evidence === null, `${field} 結果未知時不得附 commit 或證據`);
    return;
  }
  validateEvidence(record, value.evidence, `${field} 結果`);
  check(record.commit !== null && value.commit === record.commit, `${field} 結果不屬於目前的 commit`);
}

function validateRecord(record) {
  check(isObject(record), '紀錄必須是物件');
  check(TASK_ID.test(record.taskId), '任務 ID 格式不正確');
  check(record.fictional === true, '只能記錄虛構資料');
  check(isPositiveInteger(record.version), '記憶版本必須是正整數');
  check(isPositiveInteger(record.specVersion), '規格版本必須是正整數');
  check(Object.hasOwn(TRANSITIONS, record.status), `未知的狀態：${record.status}`);
  check(ROLES.includes(record.assignee), '負責角色不正確');
  check(['simulated', 'actual'].includes(record.execution), '必須標示 simulated 或 actual');
  check(isText(record.summary) && isText(record.nextStep), '缺少摘要或下一步');
  check(ROLES.includes(record.updatedBy), '更新角色不正確');
  check(
    TIMESTAMP.test(record.updatedAt) && !Number.isNaN(Date.parse(record.updatedAt)),
    '更新時間必須是 UTC 時間',
  );
  check(record.pr === null || isPositiveInteger(record.pr), 'PR 編號不正確');
  check(record.commit === null || COMMIT.test(record.commit), 'commit 必須是完整 SHA');
  check(
    Array.isArray(record.externalNotes) &&
      record.externalNotes.every((note) => isObject(note) && isText(note.from) && isText(note.text)),
    '外部文字格式不正確',
  );

  // 只看 approval 欄位；externalNotes 寫了什麼都不會變成核准
  if (BEFORE_APPROVAL.includes(record.status)) {
    check(record.approval === null, '尚未核准的狀態不得附核准紀錄');
  } else {
    validateOwnerEvidence(record, record.approval, '開工核准');
    check(record.approval.specVersion === record.specVersion, '開工核准不屬於目前的規格版本');
  }

  validateResult(record, 'tests');
  validateResult(record, 'review');

  if (NEEDS_PR.includes(record.status)) {
    check(record.pr !== null && record.commit !== null, `${record.status} 必須有 PR 和 commit`);
  }
  if (NEEDS_PASS.includes(record.status)) {
    check(record.tests.result === 'passed', '測試未通過，不得等待合併或完成');
    check(record.review.result === 'passed', '審查未通過，不得等待合併或完成');
  }
  if (record.status === 'done') {
    check(record.execution === 'actual', '模擬紀錄不得標為已完成');
    validateOwnerEvidence(record, record.merge, '合併紀錄');
    check(COMMIT.test(record.merge.commit), '合併紀錄缺少合併 commit');
  } else {
    check(record.merge === null, '只有已完成的任務可以有合併紀錄');
  }
}

function validateHistory(history) {
  check(Array.isArray(history) && history.length > 0, '沒有任何紀錄');
  history.forEach((record, index) => {
    validateRecord(record);
    check(record.version === index + 1, '記憶版本必須從 1 開始連續遞增');

    if (index === 0) {
      check(record.status === 'planned', '第一版必須是 planned');
      check(record.previousHash === null, '第一版不得有 previousHash');
      return;
    }

    const previous = history[index - 1];
    check(record.taskId === previous.taskId, '同一份紀錄的任務 ID 必須相同');
    check(record.previousHash === hashRecord(previous), `v${previous.version} 的內容已被改動`);
    check(record.execution === previous.execution, 'simulated 與 actual 不得切換，須另建任務');
    check(record.specVersion >= previous.specVersion, '規格版本不得倒退');
    // summary 就是規格內容
    check(
      record.summary === previous.summary || record.specVersion > previous.specVersion,
      '規格內容（summary）改變時必須提升規格版本',
    );
    check(Date.parse(record.updatedAt) >= Date.parse(previous.updatedAt), '更新時間不得倒退');
    check(
      TRANSITIONS[previous.status].includes(record.status) ||
        (record.status === previous.status && record.status !== 'done'),
      `不允許的狀態轉移：${previous.status} → ${record.status}`,
    );
    if (previous.approval && record.approval) {
      check(
        JSON.stringify(record.approval) === JSON.stringify(previous.approval),
        '已記錄的核准不得改寫，須退回 awaiting_approval 重新核准',
      );
    }
    check(
      record.specVersion === previous.specVersion || BEFORE_APPROVAL.includes(record.status),
      '規格改版後必須退回 awaiting_approval 重新核准',
    );
    check(
      !record.approval ||
        history
          .slice(0, index)
          .every(
            ({ approval }) =>
              !approval ||
              approval.specVersion === record.approval.specVersion ||
              approval.evidence !== record.approval.evidence,
          ),
      '不得沿用舊規格的核准證據',
    );
  });
  return history;
}

/** 以最新版為基礎追加一版；不會改動傳入的紀錄。 */
function appendVersion(history, changes) {
  validateHistory(history);
  const latest = history[history.length - 1];
  const next = structuredClone({
    ...latest,
    ...changes,
    taskId: latest.taskId,
    version: latest.version + 1,
    previousHash: hashRecord(latest),
  });
  return validateHistory([...history, next]);
}

/** 依任務 ID 讀取並驗證所有版本。 */
function loadHistory(recordsDir, taskId) {
  check(TASK_ID.test(taskId), '任務 ID 格式不正確');
  const dir = path.join(recordsDir, taskId);
  const names = fs.readdirSync(dir);
  const history = names.map((_, index) => {
    const name = `v${index + 1}.json`;
    check(names.includes(name), `${taskId} 缺少 ${name}，或含有其他檔案`);
    return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
  });
  validateHistory(history);
  check(history[0].taskId === taskId, '資料夾名稱與任務 ID 不符');
  return history;
}

/** 只追加最新一版；先核對磁碟上的舊版與傳入的紀錄一致，否則不寫入。 */
function saveLatest(recordsDir, history) {
  validateHistory(history);
  const latest = history[history.length - 1];
  const dir = path.join(recordsDir, latest.taskId);
  const saved = fs.existsSync(dir) ? loadHistory(recordsDir, latest.taskId) : [];
  check(
    saved.length === history.length - 1,
    `磁碟上已有 ${saved.length} 版，無法寫入 v${latest.version}，請重新讀取`,
  );
  saved.forEach((record, index) => {
    check(
      hashRecord(record) === hashRecord(history[index]),
      `v${record.version} 與磁碟上的紀錄不一致，請重新讀取`,
    );
  });

  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `v${latest.version}.json`);
  // wx：核對後若有人搶先寫入同一版，這裡會失敗而不是覆蓋
  fs.writeFileSync(file, `${JSON.stringify(latest, null, 2)}\n`, { flag: 'wx' });
  return file;
}

module.exports = {
  appendVersion,
  hashRecord,
  loadHistory,
  saveLatest,
  validateHistory,
};
