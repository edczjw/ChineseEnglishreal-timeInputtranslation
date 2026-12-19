// Background Script - 代理翻译请求，绕过 CORS 限制

const REQUEST_TIMEOUT_MS = 6000;
const CACHE_SIZE = 200;
const HEALTH_OK_MS = 5 * 60 * 1000;
const HEALTH_FAIL_MS = 60 * 1000;
const HEALTH_RATE_LIMIT_MS = 3 * 60 * 1000;
const HEALTH_QUOTA_MS = 10 * 60 * 1000;

function joinGoogleSegments(data) {
  if (!data || !Array.isArray(data[0])) {
    throw new Error('翻译结果格式无效');
  }

  const text = data[0]
    .map((segment) => (segment && segment[0] ? segment[0] : ''))
    .join('')
    .trim();

  if (!text) {
    throw new Error('翻译结果为空');
  }

  return text;
}

function classifyFailure(error, status) {
  const message = (error && error.message) || '';
  if (status === 429 || /429/.test(message)) return 'rate_limit';
  if (/额度/.test(message)) return 'quota';
  if (/超时/.test(message) || (error && error.name === 'AbortError')) return 'timeout';
  return 'error';
}

function cooldownMs(kind) {
  if (kind === 'quota') return HEALTH_QUOTA_MS;
  if (kind === 'rate_limit') return HEALTH_RATE_LIMIT_MS;
  return HEALTH_FAIL_MS;
}

const TRANSLATE_APIS = [
  {
    name: 'Google Translate',
    translate: async (text, signal) => {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=zh-CN&tl=en&dt=t&q=${encodeURIComponent(text)}`;
      const response = await fetch(url, { signal });
      if (!response.ok) {
        const error = new Error(`Google 接口返回 ${response.status}`);
        error.status = response.status;
        throw error;
      }
      return joinGoogleSegments(await response.json());
    },
  },
  {
    name: 'MyMemory Translate',
    translate: async (text, signal) => {
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=zh|en`;
      const response = await fetch(url, { signal });
      if (!response.ok) {
        const error = new Error(`MyMemory 接口返回 ${response.status}`);
        error.status = response.status;
        throw error;
      }
      const data = await response.json();
      const translated = data && data.responseData && data.responseData.translatedText;
      if (!translated) throw new Error('MyMemory 返回结果无效');
      if (/MYMEMORY WARNING/i.test(translated) || data.quotaFinished) {
        throw new Error('MyMemory 今日额度已用完');
      }
      return translated;
    },
  },
  {
    name: 'Google Translate Backup',
    translate: async (text, signal) => {
      const url = `https://translate.google.com/translate_a/single?client=gtx&sl=zh-CN&tl=en&dt=t&q=${encodeURIComponent(text)}`;
      const response = await fetch(url, { signal });
      if (!response.ok) {
        const error = new Error(`Google 备用接口返回 ${response.status}`);
        error.status = response.status;
        throw error;
      }
      return joinGoogleSegments(await response.json());
    },
  },
];

const memoryCache = new Map();
const inflight = new Map();
let memoryHealth = {};
let currentApiName = TRANSLATE_APIS[0].name;

function cacheKey(text) {
  return String(text || '').trim();
}

async function sessionGet(keys) {
  try {
    return await chrome.storage.session.get(keys);
  } catch {
    return {};
  }
}

async function sessionSet(values) {
  try {
    await chrome.storage.session.set(values);
  } catch {
    // 会话存储不可用时只用内存
  }
}

async function loadCacheEntry(key) {
  if (memoryCache.has(key)) return memoryCache.get(key);
  const stored = await sessionGet(['translateCache']);
  const cache = stored.translateCache || {};
  if (cache[key]) {
    memoryCache.set(key, cache[key]);
    return cache[key];
  }
  return null;
}

async function saveCacheEntry(key, value) {
  if (memoryCache.size >= CACHE_SIZE) {
    const firstKey = memoryCache.keys().next().value;
    memoryCache.delete(firstKey);
  }
  memoryCache.set(key, value);

  const stored = await sessionGet(['translateCache']);
  const cache = stored.translateCache || {};
  const keys = Object.keys(cache);
  if (keys.length >= CACHE_SIZE && !cache[key]) {
    delete cache[keys[0]];
  }
  cache[key] = value;
  await sessionSet({ translateCache: cache });
}

async function clearCache() {
  memoryCache.clear();
  await sessionSet({ translateCache: {} });
}

async function readHealth() {
  const stored = await sessionGet(['apiHealth']);
  memoryHealth = stored.apiHealth || memoryHealth || {};
  return memoryHealth;
}

async function writeHealth(health) {
  memoryHealth = health;
  await sessionSet({ apiHealth: health });
}

async function markHealth(name, ok, kind) {
  const health = await readHealth();
  const now = Date.now();
  health[name] = ok
    ? { ok: true, until: now + HEALTH_OK_MS }
    : { ok: false, until: now + cooldownMs(kind), kind: kind || 'error' };
  await writeHealth(health);
}

function orderedApis(health) {
  const now = Date.now();
  const ready = [];
  const cooling = [];

  TRANSLATE_APIS.forEach((api) => {
    const item = health[api.name];
    if (item && item.ok === false && item.until > now) {
      cooling.push(api);
    } else {
      ready.push(api);
    }
  });

  const preferred = ready.findIndex((api) => api.name === currentApiName);
  if (preferred > 0) {
    const [api] = ready.splice(preferred, 1);
    ready.unshift(api);
  }

  return ready.concat(cooling);
}

function createRequest(requestId) {
  const controller = new AbortController();
  const record = { controller, cancelled: false };
  if (requestId) inflight.set(requestId, record);
  return record;
}

function finishRequest(requestId) {
  if (requestId) inflight.delete(requestId);
}

function cancelRequest(requestId) {
  const record = inflight.get(requestId);
  if (!record) return;
  record.cancelled = true;
  record.controller.abort();
  inflight.delete(requestId);
}

async function fetchWithTimeout(api, text, parentSignal) {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), REQUEST_TIMEOUT_MS);

  const onParentAbort = () => timeout.abort();
  if (parentSignal) {
    if (parentSignal.aborted) timeout.abort();
    else parentSignal.addEventListener('abort', onParentAbort, { once: true });
  }

  try {
    return await api.translate(text, timeout.signal);
  } catch (error) {
    if (timeout.signal.aborted && !(parentSignal && parentSignal.aborted)) {
      throw new Error('翻译超时');
    }
    throw error;
  } finally {
    clearTimeout(timer);
    if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
  }
}

async function lookupGlossary(text) {
  const stored = await chrome.storage.local.get(['glossary']);
  const glossary = Array.isArray(stored.glossary) ? stored.glossary : [];
  const key = cacheKey(text);
  const hit = glossary.find((item) => item && cacheKey(item.source) === key);
  if (!hit) return null;
  const target = typeof hit.target === 'string' ? hit.target.trim() : '';
  return target || key;
}

async function translateText(text, requestId) {
  const key = cacheKey(text);
  if (!key) {
    return { success: false, error: '没有可翻译的文字' };
  }

  const glossaryHit = await lookupGlossary(key);
  if (glossaryHit) {
    return { success: true, text: glossaryHit, api: '自定义术语', cached: true };
  }

  const cached = await loadCacheEntry(key);
  if (cached && cached.text) {
    return { success: true, text: cached.text, api: cached.api, cached: true };
  }

  const record = createRequest(requestId);
  const local = await chrome.storage.local.get(['currentApi']);
  if (local.currentApi) currentApiName = local.currentApi;
  const health = await readHealth();
  const apis = orderedApis(health);
  let lastError = null;

  try {
    for (let i = 0; i < apis.length; i++) {
      if (record.cancelled) {
        return { success: false, cancelled: true };
      }

      const api = apis[i];
      try {
        const result = await fetchWithTimeout(api, key, record.controller.signal);
        if (record.cancelled) {
          return { success: false, cancelled: true };
        }

        currentApiName = api.name;
        await chrome.storage.local.set({ currentApi: api.name });
        await markHealth(api.name, true);
        await saveCacheEntry(key, { text: result, api: api.name });
        await recordStat('total');
        return { success: true, text: result, api: api.name };
      } catch (error) {
        if (record.cancelled || (record.controller.signal.aborted && error && error.name === 'AbortError')) {
          return { success: false, cancelled: true };
        }
        lastError = error;
        await markHealth(api.name, false, classifyFailure(error, error && error.status));
      }
    }
  } finally {
    finishRequest(requestId);
  }

  await recordStat('failed');
  return {
    success: false,
    error: lastError && lastError.message ? lastError.message : '所有翻译接口都不可用',
  };
}

async function recordStat(field) {
  const stored = await chrome.storage.local.get(['stats']);
  const stats = stored.stats || { total: 0, failed: 0 };
  stats[field] = (stats[field] || 0) + 1;
  await chrome.storage.local.set({ stats });
}

async function toggleTranslation() {
  const result = await chrome.storage.sync.get(['enabled']);
  const newState = result.enabled !== true;
  await chrome.storage.sync.set({ enabled: newState });

  chrome.tabs.query({}, (tabs) => {
    tabs.forEach((tab) => {
      chrome.tabs.sendMessage(tab.id, {
        action: 'updateEnabled',
        enabled: newState,
      }).catch(() => {});
    });
  });

  try {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: '中文转英文',
      message: newState ? '翻译功能已启用' : '翻译功能已禁用',
    });
  } catch {
    // 通知权限未开时不打扰页面控制台
  }

  return newState;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'translate') {
    translateText(message.text, message.requestId)
      .then(sendResponse)
      .catch((error) => {
        sendResponse({ success: false, error: error.message });
      });
    return true;
  }

  if (message.action === 'cancelTranslate') {
    cancelRequest(message.requestId);
    sendResponse({ success: true });
    return false;
  }

  if (message.action === 'getAvailableApis') {
    Promise.all([
      chrome.storage.local.get(['currentApi']),
      readHealth(),
    ]).then(([local, health]) => {
      sendResponse({
        apis: TRANSLATE_APIS.map((api) => api.name),
        current: local.currentApi || currentApiName,
        health,
      });
    });
    return true;
  }

  if (message.action === 'getStats') {
    chrome.storage.local.get(['stats'], (result) => {
      sendResponse({ stats: result.stats || { total: 0, failed: 0 } });
    });
    return true;
  }

  if (message.action === 'resetStats') {
    chrome.storage.local.set({ stats: { total: 0, failed: 0 } }, () => {
      sendResponse({ success: true });
    });
    return true;
  }

  if (message.action === 'clearCache') {
    clearCache().then(() => {
      sendResponse({ success: true });
    });
    return true;
  }

  return false;
});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'toggle-translation') {
    toggleTranslation();
  }
});

const CONTENT_FILES = ['extract.js', 'sensitive.js', 'content.js'];

async function reinjectOpenTabs() {
  let tabs = [];
  try {
    tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
  } catch {
    return;
  }

  await Promise.all(tabs.map(async (tab) => {
    if (!tab.id) return;
    try {
      await chrome.scripting.insertCSS({
        target: { tabId: tab.id, allFrames: true },
        files: ['content.css'],
      });
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        files: CONTENT_FILES,
      });
    } catch {
      // 浏览器内部页和尚未加载完的标签页会拒绝注入
    }
  }));
}

chrome.runtime.onInstalled.addListener(() => {
  reinjectOpenTabs();
});

reinjectOpenTabs();
