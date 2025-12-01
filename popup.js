// Popup脚本 - 控制扩展的启用/禁用（精细化版本）

// 调试模式
const DEBUG = true;

function debugLog(...args) {
  if (DEBUG) {
    console.log('[中文转英文扩展 - Popup]', ...args);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  debugLog('Popup 已加载');
  
  const toggleSwitch = document.getElementById('toggleSwitch');
  const statusText = document.getElementById('statusText');
  const delaySlider = document.getElementById('delaySlider');
  const delayValue = document.getElementById('delayValue');
  const resetStatsBtn = document.getElementById('resetStatsBtn');
  const clearCacheBtn = document.getElementById('clearCacheBtn');
  const totalTranslations = document.getElementById('totalTranslations');
  const cachedTranslations = document.getElementById('cachedTranslations');
  const failedTranslations = document.getElementById('failedTranslations');
  const currentApi = document.getElementById('currentApi');
  const shortcutKey = document.getElementById('shortcutKey');

  // 加载当前状态
  chrome.storage.sync.get(['enabled', 'translateDelay'], (result) => {
    const isEnabled = result.enabled !== false; // 默认启用
    const delay = result.translateDelay || 800;
    
    debugLog('加载状态:', isEnabled ? '已启用' : '已禁用', '延迟:', delay);
    
    toggleSwitch.checked = isEnabled;
    delaySlider.value = delay;
    delayValue.textContent = delay;
    
    updateStatusText(isEnabled);
    updateStats();
  });

  // 切换开关
  toggleSwitch.addEventListener('change', (e) => {
    const isEnabled = e.target.checked;
    debugLog('切换状态:', isEnabled ? '启用' : '禁用');
    chrome.storage.sync.set({ enabled: isEnabled }, () => {
      updateStatusText(isEnabled);
      debugLog('状态已保存到存储');
      
      // 通知所有标签页更新状态
      notifyAllTabs({ action: 'updateEnabled', enabled: isEnabled });
    });
  });

  // 延迟滑块
  delaySlider.addEventListener('input', (e) => {
    const delay = parseInt(e.target.value);
    delayValue.textContent = delay;
  });

  delaySlider.addEventListener('change', (e) => {
    const delay = parseInt(e.target.value);
    debugLog('更新翻译延迟:', delay);
    chrome.storage.sync.set({ translateDelay: delay }, () => {
      debugLog('延迟已保存到存储');
      notifyAllTabs({ action: 'updateDelay', delay: delay });
    });
  });

  // 重置统计
  resetStatsBtn.addEventListener('click', () => {
    if (confirm('确定要重置统计信息吗？')) {
      notifyAllTabs({ action: 'resetStats' });
      setTimeout(() => {
        updateStats();
      }, 100);
    }
  });

  // 清空缓存
  clearCacheBtn.addEventListener('click', () => {
    if (confirm('确定要清空翻译缓存吗？')) {
      notifyAllTabs({ action: 'clearCache' });
    }
  });

  // 更新状态文本
  function updateStatusText(isEnabled) {
    statusText.textContent = isEnabled ? '已启用' : '已禁用';
    statusText.style.color = isEnabled ? '#667eea' : '#999';
  }

  // 更新统计信息
  function updateStats() {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      if (tabs[0]) {
        chrome.tabs.sendMessage(tabs[0].id, { action: 'getStats' })
          .then((response) => {
            if (response && response.stats) {
              totalTranslations.textContent = response.stats.total || 0;
              cachedTranslations.textContent = response.stats.cached || 0;
              failedTranslations.textContent = response.stats.failed || 0;
            }
          })
          .catch(() => {
            // 如果无法获取统计信息，显示0
            totalTranslations.textContent = '0';
            cachedTranslations.textContent = '0';
            failedTranslations.textContent = '0';
          });
      }
    });
  }

  // 通知所有标签页
  function notifyAllTabs(message) {
    chrome.tabs.query({}, (tabs) => {
      debugLog('向', tabs.length, '个标签页发送消息:', message);
      tabs.forEach(tab => {
        chrome.tabs.sendMessage(tab.id, message)
          .then(() => {
            debugLog('消息已发送到标签页:', tab.id);
          })
          .catch(() => {
            // 忽略无法发送消息的标签页（如chrome://页面）
            debugLog('无法发送消息到标签页:', tab.id, '(可能是chrome://页面)');
          });
      });
    });
  }

  // 更新API信息
  function updateApiInfo() {
    chrome.runtime.sendMessage({ action: 'getAvailableApis' }, (response) => {
      if (response) {
        if (response.current) {
          currentApi.textContent = response.current;
        } else if (response.apis && response.apis.length > 0) {
          currentApi.textContent = response.apis[0] || '未知';
        }
      }
    });
  }

  // 更新快捷键显示（根据操作系统）
  function updateShortcutDisplay() {
    // 检测操作系统
    const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
    // 所有平台都使用 Alt+Shift+T
    shortcutKey.textContent = 'Alt+Shift+T';
    document.querySelector('.shortcut-hint').textContent = '（可在 chrome://extensions/shortcuts 中自定义）';
  }

  // 定期更新统计信息
  setInterval(updateStats, 2000); // 每2秒更新一次
  updateStats(); // 立即更新一次
  updateApiInfo(); // 更新API信息
  updateShortcutDisplay(); // 更新快捷键显示
});
