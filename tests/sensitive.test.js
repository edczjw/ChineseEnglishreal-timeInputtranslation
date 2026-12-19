const test = require('node:test');
const assert = require('node:assert/strict');
const {
  isSensitivePath,
  isExcludedPath,
  isSensitiveField,
  shouldSkipPage,
  pageKey,
} = require('../sensitive.js');

function mockField(attrs, extra) {
  const attributes = attrs || {};
  return {
    nodeType: 1,
    getAttribute(name) {
      return attributes[name] || null;
    },
    closest(selector) {
      if (extra && extra.closest) return extra.closest(selector);
      return null;
    },
  };
}

test('识别登录和支付路径', () => {
  assert.equal(isSensitivePath('/login'), true);
  assert.equal(isSensitivePath('/user/signin'), true);
  assert.equal(isSensitivePath('/checkout/pay'), true);
  assert.equal(isSensitivePath('/search'), false);
});

test('按页面键排除', () => {
  const key = pageKey('example.com', '/inbox');
  assert.equal(isExcludedPath([key], 'example.com', '/inbox'), true);
  assert.equal(isExcludedPath([key], 'example.com', '/settings'), false);
});

test('跳过密码、验证码和代码编辑器', () => {
  assert.equal(isSensitiveField(mockField({ type: 'password' })), true);
  assert.equal(isSensitiveField(mockField({ autocomplete: 'one-time-code' })), true);
  assert.equal(isSensitiveField(mockField({ name: 'captcha' })), true);
  assert.equal(
    isSensitiveField(
      mockField(
        { type: 'text' },
        { closest: (selector) => (selector.includes('monaco-editor') ? {} : null) }
      )
    ),
    true
  );
  assert.equal(isSensitiveField(mockField({ type: 'text', name: 'q' })), false);
});

test('整页跳过规则', () => {
  assert.equal(
    shouldSkipPage({
      hostname: 'example.com',
      pathname: '/login',
      skipSensitivePaths: true,
    }),
    true
  );
  assert.equal(
    shouldSkipPage({
      hostname: 'example.com',
      pathname: '/login',
      skipSensitivePaths: false,
    }),
    false
  );
  assert.equal(
    shouldSkipPage({
      hostname: 'example.com',
      pathname: '/docs',
      disabledHosts: ['example.com'],
    }),
    true
  );
});
