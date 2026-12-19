// 判断当前页、输入框是否应该跳过翻译。

const SENSITIVE_PATH_RE =
  /(^|\/)(login|log-in|signin|sign-in|signup|sign-up|register|registration|checkout|payment|passwd|password|oauth|authorize|verify|verification|captcha|2fa|mfa|otp)(\/|$)/i;

const SENSITIVE_AUTOCOMPLETE_RE =
  /^(username|email|tel|tel-national|current-password|new-password|one-time-code|cc-|transaction-)/i;

const SENSITIVE_NAME_RE =
  /(pass(word|wd)?|otp|captcha|cvv|cvc|card.?number|ssn|\bpin\b|secret|one.?time)/i;

const CODE_EDITOR_SELECTOR = '.monaco-editor, .CodeMirror, .cm-editor, .ace_editor';

function pageKey(hostname, pathname) {
  return (hostname || '') + (pathname || '/');
}

function isSensitivePath(pathname) {
  return SENSITIVE_PATH_RE.test(pathname || '');
}

function isExcludedPath(disabledPaths, hostname, pathname) {
  const key = pageKey(hostname, pathname);
  return Array.isArray(disabledPaths) && disabledPaths.includes(key);
}

function fieldHint(element) {
  if (!element || typeof element.getAttribute !== 'function') return '';
  return [
    element.getAttribute('name'),
    element.getAttribute('id'),
    element.getAttribute('autocomplete'),
    element.getAttribute('aria-label'),
    element.getAttribute('placeholder'),
  ]
    .filter(Boolean)
    .join(' ');
}

function isCodeEditor(element) {
  return Boolean(element && element.closest && element.closest(CODE_EDITOR_SELECTOR));
}

function isSensitiveField(element) {
  if (!element || element.nodeType !== 1) return true;
  if (element.closest && element.closest('[data-zh-en-ignore]')) return true;
  if (isCodeEditor(element)) return true;

  const type = (element.getAttribute('type') || '').toLowerCase();
  if (type === 'password' || type === 'email' || type === 'tel' || type === 'hidden') {
    return true;
  }

  const autocomplete = (element.getAttribute('autocomplete') || '').trim().toLowerCase();
  if (autocomplete && autocomplete !== 'on' && autocomplete !== 'off') {
    if (SENSITIVE_AUTOCOMPLETE_RE.test(autocomplete) || autocomplete.indexOf('cc-') === 0) {
      return true;
    }
  }

  return SENSITIVE_NAME_RE.test(fieldHint(element));
}

function shouldSkipPage(options) {
  const hostname = options.hostname || '';
  const pathname = options.pathname || '/';
  const disabledHosts = options.disabledHosts || [];
  const disabledPaths = options.disabledPaths || [];
  const skipSensitivePaths = options.skipSensitivePaths !== false;

  if (disabledHosts.includes(hostname)) return true;
  if (isExcludedPath(disabledPaths, hostname, pathname)) return true;
  if (skipSensitivePaths && isSensitivePath(pathname)) return true;
  return false;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    pageKey,
    isSensitivePath,
    isExcludedPath,
    isSensitiveField,
    isCodeEditor,
    shouldSkipPage,
  };
}
