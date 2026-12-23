'use strict';

function assertNonNegativeInteger(name, value) {
  // 使用安全整數，避免超大數值失去精度而算錯金額
  if (!Number.isSafeInteger(value) || value < 0) {
    const shown = typeof value === 'string' ? `"${value}"` : String(value);
    throw new TypeError(`${name} 必須是 0 以上的整數，收到：${shown}（${typeof value}）`);
  }
}

/**
 * 計算選片剩餘張數與加購費用。
 *
 * @param {object} input
 * @param {number} input.included 方案包含張數
 * @param {number} input.selected 客戶已選張數
 * @param {number} input.extraPrice 每張加購價格（新台幣整數）
 * @returns {{ remaining: number, extraCount: number, extraTotal: number }}
 * @throws {TypeError} 任一輸入不是 0 以上的整數
 * @throws {RangeError} 加購總金額超出可精確計算的範圍
 */
function calculateSelection({ included, selected, extraPrice } = {}) {
  assertNonNegativeInteger('included', included);
  assertNonNegativeInteger('selected', selected);
  assertNonNegativeInteger('extraPrice', extraPrice);

  const remaining = Math.max(included - selected, 0);
  const extraCount = Math.max(selected - included, 0);
  const extraTotal = extraCount * extraPrice;

  if (!Number.isSafeInteger(extraTotal)) {
    throw new RangeError('加購總金額超出可精確計算的範圍');
  }

  return { remaining, extraCount, extraTotal };
}

module.exports = { calculateSelection };
