// 中文实时转英文扩展 - Content Script

(function () {
  'use strict';

  const DEBUG = false;
  const ROOT_ID = 'zh-en-translate-root';
  const CONFIG = {
    cacheSize: 100,
    minLength: 1,
    maxLength: 500,
    undoMs: 8000,
  };

  const settings = {
    enabled: false,
    translateDelay: 800,
    replaceMode: 'preview',
    disabledHosts: [],
  };

  const translationCache = new Map();
  let panelState = null;
  let undoTimer = null;

  function debugLog(...args) {
    if (DEBUG) {
      console.log('[中文转英文扩展]', ...args);
    }
  }

  function currentHost() {
    return location.hostname || '';
  }

  function isActive() {
    return settings.enabled && !settings.disabledHosts.includes(currentHost());
  }

  function isChinese(text) {
    return /[\u4e00-\u9fff]/.test(text);
  }

  function getEventTarget(event) {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : null;
    return (path && path[0]) || event.target;
  }

  function getEditable(event) {
    const target = getEventTarget(event);
    if (!target || target.nodeType !== 1) return null;
    if (target.closest && target.closest('#' + ROOT_ID)) return null;

    if (target.isContentEditable) {
      return target;
    }

    const tag = target.tagName;
    if (tag === 'TEXTAREA') {
      return target.disabled || target.readOnly ? null : target;
    }

    if (tag === 'INPUT') {
      const type = (target.getAttribute('type') || 'text').toLowerCase();
      if (type !== 'text' && type !== 'search') return null;
      return target.disabled || target.readOnly ? null : target;
    }

    return null;
  }

  function isInputLike(element) {
    return element.tagName === 'INPUT' || element.tagName === 'TEXTAREA';
  }

  function getValue(element) {
    if (isInputLike(element)) return element.value || '';
    return element.innerText || element.textContent || '';
  }

  function getCursor(element) {
    if (isInputLike(element) && typeof element.selectionStart === 'number') {
      return element.selectionStart;
    }

    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) {
      return getValue(element).length;
    }

    const range = selection.getRangeAt(0);
    if (!element.contains(range.endContainer)) {
      return getValue(element).length;
    }

    const preRange = range.cloneRange();
    preRange.selectNodeContents(element);
    preRange.setEnd(range.endContainer, range.endOffset);
    return preRange.toString().length;
  }

  function extractSegment(text, cursorPos) {
    const safeCursor = Math.max(0, Math.min(cursorPos, text.length));
    let start = 0;
    let searchFrom = safeCursor - 1;

    // 句末标点属于当前句，避免“你好！”被判定成空片段
    if (searchFrom >= 0 && /[。！？!?；;\n]/.test(text[searchFrom])) {
      searchFrom -= 1;
    }

    for (let i = searchFrom; i >= 0; i--) {
      if (/[。！？!?；;\n]/.test(text[i])) {
        start = i + 1;
        break;
      }
    }

    while (start < safeCursor && /\s/.test(text[start])) {
      start += 1;
    }

    const segment = text.slice(start, safeCursor);
    if (!segment || segment.length < CONFIG.minLength || !isChinese(segment)) {
      return null;
    }

    return {
      text: segment.length > CONFIG.maxLength ? segment.slice(0, CONFIG.maxLength) : segment,
      start,
      end: start + Math.min(segment.length, CONFIG.maxLength),
      cursorPos: safeCursor,
    };
  }

  function getCacheKey(text) {
    return text.trim();
  }

  async function translateToEnglish(text) {
    const cacheKey = getCacheKey(text);
    if (translationCache.has(cacheKey)) {
      return { success: true, text: translationCache.get(cacheKey), cached: true };
    }

    const result = await new Promise((resolve) => {
      chrome.runtime.sendMessage({ action: 'translate', text }, (response) => {
        if (chrome.runtime.lastError) {
          resolve({ success: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(response || { success: false, error: '翻译服务没有返回结果' });
      });
    });

    if (result.success && result.text) {
      if (translationCache.size >= CONFIG.cacheSize) {
        const firstKey = translationCache.keys().next().value;
        translationCache.delete(firstKey);
      }
      translationCache.set(cacheKey, result.text);
    }

    return result;
  }

  function ensureRoot() {
    let root = document.getElementById(ROOT_ID);
    if (root) return root;

    root = document.createElement('div');
    root.id = ROOT_ID;
    document.documentElement.appendChild(root);
    return root;
  }

  function hidePanel() {
    const root = document.getElementById(ROOT_ID);
    if (root) root.innerHTML = '';
    panelState = null;
    if (undoTimer) {
      clearTimeout(undoTimer);
      undoTimer = null;
    }
  }

  function placePanel(root, element) {
    const rect = element.getBoundingClientRect();
    const panel = root.firstElementChild;
    if (!panel) return;

    const panelRect = panel.getBoundingClientRect();
    let top = rect.bottom + 8;
    let left = rect.left;

    if (top + panelRect.height > window.innerHeight - 8) {
      top = Math.max(8, rect.top - panelRect.height - 8);
    }
    if (left + panelRect.width > window.innerWidth - 8) {
      left = Math.max(8, window.innerWidth - panelRect.width - 8);
    }

    root.style.top = top + 'px';
    root.style.left = left + 'px';
  }

  function renderPanel(element, options) {
    const root = ensureRoot();
    const panel = document.createElement('div');
    panel.className = 'zh-en-panel';

    const kicker = document.createElement('div');
    kicker.className = 'zh-en-kicker';
    kicker.textContent = options.kicker;
    panel.appendChild(kicker);

    const text = document.createElement('div');
    text.className = 'zh-en-text' + (options.error ? ' error' : '');
    text.textContent = options.text;
    panel.appendChild(text);

    if (options.actions && options.actions.length) {
      const actions = document.createElement('div');
      actions.className = 'zh-en-actions';
      options.actions.forEach((action) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = action.primary ? 'primary' : 'secondary';
        button.textContent = action.label;
        button.addEventListener('click', action.onClick);
        actions.appendChild(button);
      });
      panel.appendChild(actions);
    }

    if (options.hint) {
      const hint = document.createElement('div');
      hint.className = 'zh-en-hint';
      hint.textContent = options.hint;
      panel.appendChild(hint);
    }

    root.innerHTML = '';
    root.appendChild(panel);
    panel.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });
    placePanel(root, element);
    panelState = { element, ...(options.state || {}) };
  }

  function showStatus(element, message) {
    renderPanel(element, {
      kicker: '中文转英文',
      text: message,
    });
  }

  function showError(element, message) {
    renderPanel(element, {
      kicker: '翻译失败',
      text: message || '暂时无法完成翻译，请稍后重试',
      error: true,
      hint: '原文没有被改动',
      actions: [
        {
          label: '关闭',
          onClick: hidePanel,
        },
      ],
    });
  }

  function applyReplacement(element, segment, translated) {
    const currentValue = getValue(element);
    const latest = extractSegment(currentValue, getCursor(element)) || segment;
    const start = latest.start;
    const end = latest.end;
    const original = currentValue.slice(start, end);

    if (!original || original === translated) {
      return false;
    }

    element._applying = true;
    const previousValue = currentValue;

    try {
      if (isInputLike(element)) {
        element.setRangeText(translated, start, end, 'end');
        element.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        const nextValue = currentValue.slice(0, start) + translated + currentValue.slice(end);
        element.textContent = nextValue;
        placeCaretAtEnd(element);
        element.dispatchEvent(new Event('input', { bubbles: true }));
      }
    } finally {
      element._applying = false;
    }

    element._undoSnapshot = {
      previousValue,
      appliedValue: getValue(element),
    };
    return true;
  }

  function placeCaretAtEnd(element) {
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  function restoreOriginal(element) {
    const snapshot = element._undoSnapshot;
    if (!snapshot) return;
    if (getValue(element) !== snapshot.appliedValue) {
      element._undoSnapshot = null;
      hidePanel();
      return;
    }

    element._applying = true;
    try {
      if (isInputLike(element)) {
        element.value = snapshot.previousValue;
        const pos = snapshot.previousValue.length;
        element.setSelectionRange(pos, pos);
        element.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        element.textContent = snapshot.previousValue;
        placeCaretAtEnd(element);
        element.dispatchEvent(new Event('input', { bubbles: true }));
      }
    } finally {
      element._applying = false;
      element._undoSnapshot = null;
    }
    hidePanel();
  }

  function showUndo(element) {
    renderPanel(element, {
      kicker: '已替换为英文',
      text: '如果需要，可以还原刚才的中文原文。',
      actions: [
        {
          label: '还原原文',
          primary: true,
          onClick: () => restoreOriginal(element),
        },
        {
          label: '关闭',
          onClick: hidePanel,
        },
      ],
    });

    undoTimer = setTimeout(hidePanel, CONFIG.undoMs);
  }

  function showPreview(element, segment, translated) {
    renderPanel(element, {
      kicker: '译文预览',
      text: translated,
      hint: '按 Esc 可关闭，原文会保留',
      state: { segment, translated },
      actions: [
        {
          label: '替换原文',
          primary: true,
          onClick: () => {
            if (applyReplacement(element, segment, translated)) {
              showUndo(element);
            } else {
              hidePanel();
            }
          },
        },
        {
          label: '保留中文',
          onClick: hidePanel,
        },
      ],
    });
  }

  async function runTranslate(element) {
    if (!isActive() || element._isComposing || element._applying) return;

    const value = getValue(element);
    const segment = extractSegment(value, getCursor(element));
    if (!segment) {
      hidePanel();
      return;
    }

    const seq = (element._translateSeq || 0) + 1;
    element._translateSeq = seq;
    showStatus(element, '正在翻译...');

    const result = await translateToEnglish(segment.text);
    if (seq !== element._translateSeq) return;
    if (!isActive()) {
      hidePanel();
      return;
    }

    const latestValue = getValue(element);
    const latestSegment = extractSegment(latestValue, getCursor(element));
    if (!latestSegment || latestSegment.text !== segment.text) {
      hidePanel();
      scheduleTranslate(element);
      return;
    }

    if (!result.success || !result.text) {
      showError(element, result.error || '翻译失败');
      return;
    }

    if (result.text.trim() === segment.text.trim()) {
      hidePanel();
      return;
    }

    if (settings.replaceMode === 'auto') {
      if (applyReplacement(element, latestSegment, result.text)) {
        showUndo(element);
      } else {
        hidePanel();
      }
      return;
    }

    showPreview(element, latestSegment, result.text);
  }

  function scheduleTranslate(element) {
    if (!element || !isActive() || element._isComposing || element._applying) {
      return;
    }

    clearTimeout(element._translateTimeout);
    element._translateTimeout = setTimeout(() => {
      runTranslate(element);
    }, settings.translateDelay);
  }

  function onCompositionStart(event) {
    const element = getEditable(event);
    if (!element) return;
    element._isComposing = true;
    clearTimeout(element._translateTimeout);
    hidePanel();
  }

  function onCompositionEnd(event) {
    const element = getEditable(event);
    if (!element) return;
    element._isComposing = false;
    scheduleTranslate(element);
  }

  function onInput(event) {
    const element = getEditable(event);
    if (!element || element._isComposing || element._applying) return;
    hidePanel();
    scheduleTranslate(element);
  }

  function onKeyDown(event) {
    if (event.key === 'Escape') {
      hidePanel();
      return;
    }

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
      const element = getEditable(event) || (panelState && panelState.element);
      if (element && element._undoSnapshot) {
        event.preventDefault();
        restoreOriginal(element);
      }
    }
  }

  function onViewportChange() {
    if (!panelState || !panelState.element) return;
    const root = document.getElementById(ROOT_ID);
    if (root && root.firstElementChild) {
      placePanel(root, panelState.element);
    }
  }

  function applySettings(next) {
    if (typeof next.enabled === 'boolean') settings.enabled = next.enabled;
    if (typeof next.translateDelay === 'number') settings.translateDelay = next.translateDelay;
    if (next.replaceMode === 'auto' || next.replaceMode === 'preview') {
      settings.replaceMode = next.replaceMode;
    }
    if (Array.isArray(next.disabledHosts)) settings.disabledHosts = next.disabledHosts;
    if (!isActive()) hidePanel();
  }

  chrome.storage.sync.get(
    ['enabled', 'translateDelay', 'replaceMode', 'disabledHosts'],
    (result) => {
      applySettings({
        enabled: result.enabled === true,
        translateDelay: result.translateDelay || 800,
        replaceMode: result.replaceMode || 'preview',
        disabledHosts: result.disabledHosts || [],
      });
      debugLog('设置已加载', settings);
    }
  );

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'sync') return;
    const next = {};
    if (changes.enabled) next.enabled = changes.enabled.newValue === true;
    if (changes.translateDelay) next.translateDelay = changes.translateDelay.newValue;
    if (changes.replaceMode) next.replaceMode = changes.replaceMode.newValue;
    if (changes.disabledHosts) next.disabledHosts = changes.disabledHosts.newValue || [];
    applySettings(next);
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'updateEnabled') {
      applySettings({ enabled: message.enabled === true });
      sendResponse({ success: true });
    } else if (message.action === 'updateSettings') {
      applySettings(message.settings || {});
      sendResponse({ success: true });
    } else if (message.action === 'clearCache') {
      translationCache.clear();
      sendResponse({ success: true });
    } else if (message.action === 'getPageState') {
      sendResponse({
        host: currentHost(),
        active: isActive(),
        enabled: settings.enabled,
        siteDisabled: settings.disabledHosts.includes(currentHost()),
      });
    }
    return true;
  });

  document.addEventListener('compositionstart', onCompositionStart, true);
  document.addEventListener('compositionend', onCompositionEnd, true);
  document.addEventListener('input', onInput, true);
  document.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('scroll', onViewportChange, true);
  window.addEventListener('resize', onViewportChange);

  debugLog('Content Script 已加载');
})();
