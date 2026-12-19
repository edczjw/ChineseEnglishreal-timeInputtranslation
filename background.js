// Background Script - 代理翻译请求，绕过 CORS 限制

const DEBUG = false;
const REQUEST_TIMEOUT_MS = 6000;

function debugLog(...args) {
  if (DEBUG) {
    console.log('[中文转英文扩展 - Background]', ...args);
  }
}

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

const TRANSLATE_APIS = [
  {
    name: 'Google Translate',
    translate: async (text) => {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=zh-CN&tl=en&dt=t&q=${encodeURIComponent(text)}`;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Google 接口返回 ${response.status}`);
      return joinGoogleSegments(await response.json());
    },
  },
  {
    name: 'MyMemory Translate',
    translate: async (text) => {
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=zh|en`;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`MyMemory 接口返回 ${response.status}`);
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
    translate: async (text) => {
      const url = `https://translate.google.com/translate_a/single?client=gtx&sl=zh-CN&tl=en&dt=t&q=${encodeURIComponent(text)}`;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Google 备用接口返回 ${response.status}`);
      return joinGoogleSegments(await response.json());
    },
  },
];

let currentApiIndex = 0;
let currentApiName = TRANSLATE_APIS[0].name;

async function translateText(text) {
  let lastError = null;
  debugLog('开始翻译，长度:', text.length);

  for (let attempt = 0; attempt < TRANSLATE_APIS.length; attempt++) {
    const apiIndex = (currentApiIndex + attempt) % TRANSLATE_APIS.length;
    const api = TRANSLATE_APIS[apiIndex];

    try {
      const result = await Promise.race([
        api.translate(text),
        new Promise((_, reject) => {
          setTimeout(() => reject(new Error('翻译超时')), REQUEST_TIMEOUT_MS);
        }),
      ]);

      currentApiIndex = apiIndex;
      currentApiName = api.name;
      await chrome.storage.local.set({ currentApi: api.name });
      await recordStat('total');
      debugLog('翻译成功:', api.name);
      return { success: true, text: result, api: api.name };
    } catch (error) {
      lastError = error;
      debugLog(api.name, '失败:', error.message);
    }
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
  } catch (error) {
    debugLog('通知创建失败:', error);
  }

  return newState;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message.action === 'translate') {
    translateText(message.text)
      .then(sendResponse)
      .catch((error) => {
        sendResponse({ success: false, error: error.message });
      });
    return true;
  }

  if (message.action === 'getAvailableApis') {
    chrome.storage.local.get(['currentApi'], (result) => {
      sendResponse({
        apis: TRANSLATE_APIS.map((api) => api.name),
        current: result.currentApi || currentApiName,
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

  return true;
});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'toggle-translation') {
    toggleTranslation();
  }
});

debugLog('Background Script 已加载');
