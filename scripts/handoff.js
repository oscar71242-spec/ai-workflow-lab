'use strict';

// 用法：npm run handoff -- DEMO-001
const path = require('node:path');
const { hashRecord, loadHistory } = require('../src/collaboration');

const recordsDir = path.join(__dirname, '..', 'docs', 'collaboration', 'records');

try {
  const taskId = process.argv[2];
  if (!taskId) throw new Error('請提供任務 ID，例如 DEMO-001');
  const latest = loadHistory(recordsDir, taskId).at(-1);
  console.log(JSON.stringify(latest, null, 2));
  console.log(`讀到：${latest.taskId} 記憶 v${latest.version}／規格 v${latest.specVersion}`);
  console.log(`指紋：${hashRecord(latest)}`);
} catch (error) {
  console.error(`讀取失敗：${error.message}`);
  process.exitCode = 1;
}
