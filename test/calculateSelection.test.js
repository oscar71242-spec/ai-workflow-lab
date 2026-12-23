'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { calculateSelection } = require('../src/calculateSelection');

const valid = { included: 20, selected: 15, extraPrice: 100 };

const cases = [
  ['未選滿', valid, { remaining: 5, extraCount: 0, extraTotal: 0 }],
  ['剛好選滿', { ...valid, selected: 20 }, { remaining: 0, extraCount: 0, extraTotal: 0 }],
  ['超出方案', { ...valid, selected: 23 }, { remaining: 0, extraCount: 3, extraTotal: 300 }],
  ['全部為 0', { included: 0, selected: 0, extraPrice: 0 }, { remaining: 0, extraCount: 0, extraTotal: 0 }],
  ['方案 0 張時全部加購', { included: 0, selected: 2, extraPrice: 50 }, { remaining: 0, extraCount: 2, extraTotal: 100 }],
  ['加購單價為 0', { included: 20, selected: 23, extraPrice: 0 }, { remaining: 0, extraCount: 3, extraTotal: 0 }],
];

for (const [name, input, expected] of cases) {
  test(`計算：${name}`, () => {
    assert.deepEqual(calculateSelection(input), expected);
  });
}

const invalidValues = [
  ['負數', -1],
  ['小數', 1.5],
  ['文字', 'abc'],
  ['數字文字', '20'],
  ['空字串', ''],
  ['NaN', NaN],
  ['Infinity', Infinity],
  ['null', null],
  ['undefined', undefined],
  ['超出安全整數', Number.MAX_SAFE_INTEGER + 1],
];

for (const field of ['included', 'selected', 'extraPrice']) {
  for (const [name, value] of invalidValues) {
    test(`錯誤：${field} 為${name}`, () => {
      assert.throws(() => calculateSelection({ ...valid, [field]: value }), {
        name: 'TypeError',
        message: new RegExp(`^${field} 必須是 0 以上的整數`),
      });
    });
  }
}

test('錯誤：未傳入任何參數', () => {
  assert.throws(() => calculateSelection(), { name: 'TypeError', message: /^included 必須是/ });
});

test('錯誤：總金額超出安全整數', () => {
  assert.throws(
    () => calculateSelection({ included: 0, selected: 2, extraPrice: Number.MAX_SAFE_INTEGER }),
    { name: 'RangeError', message: /加購總金額超出/ },
  );
});
