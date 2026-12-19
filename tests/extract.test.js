const test = require('node:test');
const assert = require('node:assert/strict');
const { extractSegment, isChinese } = require('../extract.js');

test('识别中文', () => {
  assert.equal(isChinese('你好'), true);
  assert.equal(isChinese('hello'), false);
});

test('提取光标前的当前句，保留逗号和句末标点', () => {
  const text = '先写一句。你好，世界！';
  const segment = extractSegment(text, text.length);
  assert.equal(segment.text, '你好，世界！');
});

test('中英混排留在同一句', () => {
  const text = '请打开 GitHub 页面';
  const segment = extractSegment(text, text.length);
  assert.equal(segment.text, '请打开 GitHub 页面');
});

test('没有中文时不提取', () => {
  assert.equal(extractSegment('hello world', 11), null);
});

test('超过上限时截断', () => {
  const text = '中'.repeat(20);
  const segment = extractSegment(text, text.length, { maxLength: 8 });
  assert.equal(segment.text.length, 8);
});
