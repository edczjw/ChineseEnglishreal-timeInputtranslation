// 中文实时转英文扩展 - Content Script

(function () {
  'use strict';

  if (globalThis.__ZH_EN_BOOTED__) return;
  globalThis.__ZH_EN_BOOTED__ = true;

  const ROOT_ID = 'zh-en-translate-root';
  const CONFIG = {
    minLength: 1,
    maxLength: 500,
    undoMs: 8000,
  };

  const settings = {
    enabled: false,
    translateDelay: 800,
    replaceMode: 'preview',
    disabledHosts: [],
    disabledPaths: [],
    skipSensitivePaths: true,
  };

  let panelState = null;
  let undoTimer = null;
  let panelHost = null;
  let panelMount = null;
  let panelCss = '';
  let activeRequestId = 0;
  let requestSeq = 0;

  const panelCssReady = fetch(chrome.runtime.getURL('panel.css'))
    .then((response) => response.text())
    .then((css) => {
      panelCss = css;
      return css;
    })
    .catch(() => '');

  function extensionAlive() {
    try {
      return Boolean(chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  function currentHost() {
    return location.hostname || '';
  }

  function currentPath() {
    return location.pathname || '/';
  }

  function isActive() {
    if (!settings.enabled || !extensionAlive()) return false;
    return !shouldSkipPage({
      hostname: currentHost(),
      pathname: currentPath(),
      disabledHosts: settings.disabledHosts,
      disabledPaths: settings.disabledPaths,
      skipSensitivePaths: settings.skipSensitivePaths,
    });
  }

  function getEventTarget(event) {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : null;
    return (path && path[0]) || event.target;
  }

  function isFromPanel(event) {
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    return path.some((node) => node && node.id === ROOT_ID);
  }

  function getEditable(event) {
    if (isFromPanel(event)) return null;

    const target = getEventTarget(event);
    if (!target || target.nodeType !== 1) return null;
    if (isSensitiveField(target)) return null;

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

  function cancelActiveRequest() {
    if (!activeRequestId || !extensionAlive()) {
      activeRequestId = 0;
      return;
    }
    const requestId = activeRequestId;
    activeRequestId = 0;
    try {
      chrome.runtime.sendMessage({ action: 'cancelTranslate', requestId });
    } catch {
      // 扩展已重载
    }
  }

  async function translateToEnglish(text) {
    if (!extensionAlive()) {
      return { success: false, error: '扩展已重新加载，请刷新页面后再试' };
    }

    cancelActiveRequest();
    requestSeq += 1;
    const requestId = requestSeq;
    activeRequestId = requestId;

    const result = await new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage({ action: 'translate', text, requestId }, (response) => {
          if (chrome.runtime.lastError) {
            resolve({
              success: false,
              error: extensionAlive()
                ? chrome.runtime.lastError.message
                : '扩展已重新加载，请刷新页面后再试',
            });
            return;
          }
          resolve(response || { success: false, error: '翻译服务没有返回结果' });
        });
      } catch {
        resolve({ success: false, error: '扩展已重新加载，请刷新页面后再试' });
      }
    });

    if (activeRequestId === requestId) {
      activeRequestId = 0;
    }
    return result;
  }

  async function ensureRoot() {
    if (panelHost && panelHost.isConnected && panelMount) return panelMount;

    await panelCssReady;

    panelHost = document.createElement('div');
    panelHost.id = ROOT_ID;
    const shadow = panelHost.attachShadow({ mode: 'closed' });

    const style = document.createElement('style');
    style.textContent = panelCss;
    shadow.appendChild(style);

    panelMount = document.createElement('div');
    panelMount.className = 'zh-en-mount';
    shadow.appendChild(panelMount);

    document.documentElement.appendChild(panelHost);
    return panelMount;
  }

  function hidePanel() {
    cancelActiveRequest();
    if (panelMount) panelMount.innerHTML = '';
    panelState = null;
    if (undoTimer) {
      clearTimeout(undoTimer);
      undoTimer = null;
    }
  }

  function placePanel(element) {
    if (!panelHost || !panelMount) return;
    const panel = panelMount.firstElementChild;
    if (!panel) return;

    const rect = element.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    const gap = 8;
    const margin = 8;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let top = rect.bottom + gap;
    let left = rect.left;
    const fitsBelow = top + panelRect.height <= vh - margin;

    if (!fitsBelow) {
      const rightSide = rect.right + gap;
      const leftSide = rect.left - gap - panelRect.width;
      const fitsRight = rightSide + panelRect.width <= vw - margin;
      const fitsLeft = leftSide >= margin;
      const sideTop = Math.min(Math.max(margin, rect.top), vh - panelRect.height - margin);

      if (fitsRight) {
        left = rightSide;
        top = sideTop;
      } else if (fitsLeft) {
        left = leftSide;
        top = sideTop;
      } else if (rect.top - gap - panelRect.height >= margin) {
        top = rect.top - gap - panelRect.height;
      } else {
        top = Math.max(margin, vh - panelRect.height - margin);
      }
    }

    if (left + panelRect.width > vw - margin) {
      left = Math.max(margin, vw - panelRect.width - margin);
    }
    if (left < margin) left = margin;

    panelHost.style.top = top + 'px';
    panelHost.style.left = left + 'px';
  }

  async function renderPanel(element, options) {
    const mount = await ensureRoot();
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

    mount.innerHTML = '';
    mount.appendChild(panel);
    panel.addEventListener('mousedown', (event) => {
      event.preventDefault();
    });
    placePanel(element);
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
    const latest = extractSegment(currentValue, getCursor(element), CONFIG) || segment;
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
    if (isSensitiveField(element)) return;

    const value = getValue(element);
    const segment = extractSegment(value, getCursor(element), CONFIG);
    if (!segment) {
      hidePanel();
      return;
    }

    const seq = (element._translateSeq || 0) + 1;
    element._translateSeq = seq;
    showStatus(element, '正在翻译...');

    const result = await translateToEnglish(segment.text);
    if (seq !== element._translateSeq) return;
    if (result && result.cancelled) return;
    if (!isActive()) {
      hidePanel();
      return;
    }

    const latestValue = getValue(element);
    const latestSegment = extractSegment(latestValue, getCursor(element), CONFIG);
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
      runTranslate(element).catch(() => {
        showError(element, extensionAlive() ? '翻译失败' : '扩展已重新加载，请刷新页面后再试');
      });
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

  function showReloadHint() {
    const existing = document.getElementById(ROOT_ID);
    if (existing) existing.remove();
    const host = document.createElement('div');
    host.id = ROOT_ID;
    host.style.cssText = [
      'all:initial',
      'position:fixed',
      'z-index:10000',
      'left:16px',
      'bottom:16px',
      'font-family:-apple-system,BlinkMacSystemFont,sans-serif',
    ].join(';');
    const card = document.createElement('div');
    card.textContent = '扩展已更新，请刷新此页面后再翻译';
    card.style.cssText = [
      'display:block',
      'background:#fff',
      'color:#0f172a',
      'border:1px solid #dbe3f0',
      'border-radius:10px',
      'box-shadow:0 10px 30px rgba(15,23,42,.16)',
      'padding:10px 12px',
      'font-size:13px',
    ].join(';');
    host.appendChild(card);
    document.documentElement.appendChild(host);
  }

  function onInput(event) {
    if (!extensionAlive()) {
      showReloadHint();
      return;
    }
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
    if (panelMount && panelMount.firstElementChild) {
      placePanel(panelState.element);
    }
  }

  function applySettings(next) {
    if (typeof next.enabled === 'boolean') settings.enabled = next.enabled;
    if (typeof next.translateDelay === 'number') settings.translateDelay = next.translateDelay;
    if (next.replaceMode === 'auto' || next.replaceMode === 'preview') {
      settings.replaceMode = next.replaceMode;
    }
    if (Array.isArray(next.disabledHosts)) settings.disabledHosts = next.disabledHosts;
    if (Array.isArray(next.disabledPaths)) settings.disabledPaths = next.disabledPaths;
    if (typeof next.skipSensitivePaths === 'boolean') {
      settings.skipSensitivePaths = next.skipSensitivePaths;
    }
    if (!isActive()) hidePanel();
  }

  chrome.storage.sync.get(
    ['enabled', 'translateDelay', 'replaceMode', 'disabledHosts', 'skipSensitivePaths'],
    (result) => {
      chrome.storage.local.get(['disabledPaths'], (local) => {
        applySettings({
          enabled: result.enabled === true,
          translateDelay: result.translateDelay || 800,
          replaceMode: result.replaceMode || 'preview',
          disabledHosts: result.disabledHosts || [],
          skipSensitivePaths: result.skipSensitivePaths !== false,
          disabledPaths: local.disabledPaths || [],
        });
      });
    }
  );

  chrome.storage.onChanged.addListener((changes, areaName) => {
    const next = {};
    if (areaName === 'sync') {
      if (changes.enabled) next.enabled = changes.enabled.newValue === true;
      if (changes.translateDelay) next.translateDelay = changes.translateDelay.newValue;
      if (changes.replaceMode) next.replaceMode = changes.replaceMode.newValue;
      if (changes.disabledHosts) next.disabledHosts = changes.disabledHosts.newValue || [];
      if (changes.skipSensitivePaths) {
        next.skipSensitivePaths = changes.skipSensitivePaths.newValue !== false;
      }
    }
    if (areaName === 'local' && changes.disabledPaths) {
      next.disabledPaths = changes.disabledPaths.newValue || [];
    }
    if (Object.keys(next).length) applySettings(next);
  });

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'updateEnabled') {
      applySettings({ enabled: message.enabled === true });
      sendResponse({ success: true });
      return false;
    }
    if (message.action === 'updateSettings') {
      applySettings(message.settings || {});
      sendResponse({ success: true });
      return false;
    }
    if (message.action === 'getPageState') {
      sendResponse({
        host: currentHost(),
        path: currentPath(),
        pageKey: pageKey(currentHost(), currentPath()),
        active: isActive(),
        enabled: settings.enabled,
        siteDisabled: settings.disabledHosts.includes(currentHost()),
        pathDisabled: isExcludedPath(settings.disabledPaths, currentHost(), currentPath()),
        sensitivePath: settings.skipSensitivePaths && isSensitivePath(currentPath()),
      });
      return false;
    }
    return false;
  });

  document.addEventListener('compositionstart', onCompositionStart, true);
  document.addEventListener('compositionend', onCompositionEnd, true);
  document.addEventListener('input', onInput, true);
  document.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('scroll', onViewportChange, true);
  window.addEventListener('resize', onViewportChange);
})();
