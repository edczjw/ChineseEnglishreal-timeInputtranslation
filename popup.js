const toggleSwitch = document.getElementById('toggleSwitch');
const statusText = document.getElementById('statusText');
const siteSwitch = document.getElementById('siteSwitch');
const siteHost = document.getElementById('siteHost');
const pageSwitch = document.getElementById('pageSwitch');
const pagePath = document.getElementById('pagePath');
const modeSelect = document.getElementById('modeSelect');
const delaySlider = document.getElementById('delaySlider');
const delayValue = document.getElementById('delayValue');
const resetStatsBtn = document.getElementById('resetStatsBtn');
const clearCacheBtn = document.getElementById('clearCacheBtn');
const openOptionsBtn = document.getElementById('openOptionsBtn');
const totalTranslations = document.getElementById('totalTranslations');
const failedTranslations = document.getElementById('failedTranslations');
const currentApi = document.getElementById('currentApi');
const shortcutKey = document.getElementById('shortcutKey');
const feedbackText = document.getElementById('feedbackText');

let currentHostName = '';
let currentPageKey = '';
let skipSensitivePaths = true;

function setFeedback(message) {
  feedbackText.textContent = message || '';
}

function updateStatusText(isEnabled) {
  statusText.textContent = isEnabled ? '已启用' : '已关闭';
}

function notifyAllTabs(message) {
  chrome.tabs.query({}, (tabs) => {
    tabs.forEach((tab) => {
      chrome.tabs.sendMessage(tab.id, message).catch(() => {});
    });
  });
}

function updateStats() {
  chrome.runtime.sendMessage({ action: 'getStats' }, (response) => {
    const stats = (response && response.stats) || { total: 0, failed: 0 };
    totalTranslations.textContent = stats.total || 0;
    failedTranslations.textContent = stats.failed || 0;
  });
}

function updateApiInfo() {
  chrome.runtime.sendMessage({ action: 'getAvailableApis' }, (response) => {
    const name = (response && response.current) || '待命';
    currentApi.textContent = name.replace(' Translate', '').replace(' Backup', ' 备用');
  });
}

function updateShortcutDisplay() {
  chrome.commands.getAll((commands) => {
    const command = (commands || []).find((item) => item.name === 'toggle-translation');
    shortcutKey.textContent = (command && command.shortcut) || '未设置';
  });
}

function getActiveTab() {
  return new Promise((resolve) => {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      resolve(tabs[0] || null);
    });
  });
}

function isSensitivePath(pathname) {
  return /(^|\/)(login|log-in|signin|sign-in|signup|sign-up|register|registration|checkout|payment|passwd|password|oauth|authorize|verify|verification|captcha|2fa|mfa|otp)(\/|$)/i.test(
    pathname || ''
  );
}

async function loadSiteState(disabledHosts, disabledPaths) {
  const tab = await getActiveTab();
  if (!tab || !tab.url || !/^https?:/.test(tab.url)) {
    currentHostName = '';
    currentPageKey = '';
    siteHost.textContent = '当前页面不支持';
    pagePath.textContent = '当前页面不支持';
    siteSwitch.checked = false;
    pageSwitch.checked = false;
    siteSwitch.disabled = true;
    pageSwitch.disabled = true;
    return;
  }

  const url = new URL(tab.url);
  currentHostName = url.hostname;
  currentPageKey = url.hostname + url.pathname;
  siteHost.textContent = currentHostName;

  if (tab.id) {
    chrome.tabs.sendMessage(tab.id, { action: 'getPageState' }, () => {
      if (chrome.runtime.lastError) {
        setFeedback('这个页面还是旧脚本，请刷新后再试');
      }
    });
  }
  siteSwitch.disabled = false;
  siteSwitch.checked = !disabledHosts.includes(currentHostName);

  const sensitive = skipSensitivePaths && isSensitivePath(url.pathname);
  pagePath.textContent = sensitive ? url.pathname + '（登录或支付页，已跳过）' : url.pathname;
  pageSwitch.disabled = sensitive || !siteSwitch.checked;
  pageSwitch.checked = !sensitive && !disabledPaths.includes(currentPageKey);
}

document.addEventListener('DOMContentLoaded', async () => {
  const result = await chrome.storage.sync.get([
    'enabled',
    'translateDelay',
    'replaceMode',
    'disabledHosts',
    'skipSensitivePaths',
  ]);
  const local = await chrome.storage.local.get(['disabledPaths']);

  const isEnabled = result.enabled === true;
  const delay = result.translateDelay || 800;
  const replaceMode = result.replaceMode || 'preview';
  const disabledHosts = result.disabledHosts || [];
  const disabledPaths = local.disabledPaths || [];
  skipSensitivePaths = result.skipSensitivePaths !== false;

  toggleSwitch.checked = isEnabled;
  delaySlider.value = delay;
  delayValue.textContent = delay;
  modeSelect.value = replaceMode;
  updateStatusText(isEnabled);
  await loadSiteState(disabledHosts, disabledPaths);
  updateStats();
  updateApiInfo();
  updateShortcutDisplay();
});

toggleSwitch.addEventListener('change', async (event) => {
  const isEnabled = event.target.checked;
  await chrome.storage.sync.set({ enabled: isEnabled });
  updateStatusText(isEnabled);
  notifyAllTabs({ action: 'updateEnabled', enabled: isEnabled });
});

siteSwitch.addEventListener('change', async (event) => {
  if (!currentHostName) return;

  const stored = await chrome.storage.sync.get(['disabledHosts']);
  const disabledHosts = new Set(stored.disabledHosts || []);

  if (event.target.checked) {
    disabledHosts.delete(currentHostName);
  } else {
    disabledHosts.add(currentHostName);
  }

  const nextHosts = Array.from(disabledHosts);
  await chrome.storage.sync.set({ disabledHosts: nextHosts });
  notifyAllTabs({ action: 'updateSettings', settings: { disabledHosts: nextHosts } });
  pageSwitch.disabled = !event.target.checked;
  setFeedback(event.target.checked ? '已在当前网站启用' : '已在当前网站关闭');
});

pageSwitch.addEventListener('change', async (event) => {
  if (!currentPageKey) return;

  const stored = await chrome.storage.local.get(['disabledPaths']);
  const disabledPaths = new Set(stored.disabledPaths || []);

  if (event.target.checked) {
    disabledPaths.delete(currentPageKey);
  } else {
    disabledPaths.add(currentPageKey);
  }

  const nextPaths = Array.from(disabledPaths);
  await chrome.storage.local.set({ disabledPaths: nextPaths });
  notifyAllTabs({ action: 'updateSettings', settings: { disabledPaths: nextPaths } });
  setFeedback(event.target.checked ? '已在当前页面启用' : '已在当前页面关闭');
});

modeSelect.addEventListener('change', async (event) => {
  const replaceMode = event.target.value;
  await chrome.storage.sync.set({ replaceMode });
  notifyAllTabs({ action: 'updateSettings', settings: { replaceMode } });
});

delaySlider.addEventListener('input', (event) => {
  delayValue.textContent = event.target.value;
});

delaySlider.addEventListener('change', async (event) => {
  const delay = parseInt(event.target.value, 10);
  await chrome.storage.sync.set({ translateDelay: delay });
  notifyAllTabs({ action: 'updateSettings', settings: { translateDelay: delay } });
});

resetStatsBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ action: 'resetStats' }, () => {
    updateStats();
    setFeedback('统计已重置');
  });
});

clearCacheBtn.addEventListener('click', () => {
  chrome.runtime.sendMessage({ action: 'clearCache' }, () => {
    setFeedback('缓存已清空');
  });
});

openOptionsBtn.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});
