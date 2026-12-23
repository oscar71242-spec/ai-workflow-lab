'use strict';

// 任務 003 測試用：故意失敗，請勿合併
const { test } = require('node:test');
const assert = require('node:assert/strict');

test('故意失敗：驗證保護規則會擋下合併', () => {
  assert.equal(1, 2);
});
