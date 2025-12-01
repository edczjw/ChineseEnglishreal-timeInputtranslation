// Background Script - 代理翻译请求，绕过CORS限制

// 调试模式
const DEBUG = true;

function debugLog(...args) {
  if (DEBUG) {
    console.log('[中文转英文扩展 - Background]', ...args);
  }
}

// 翻译API列表（按优先级排序）
const TRANSLATE_APIS = [
  {
    name: 'Google Translate',
    translate: async (text) => {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=zh-CN&tl=en&dt=t&q=${encodeURIComponent(text)}`;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (data && data[0] && data[0][0] && data[0][0][0]) {
        return data[0][0][0];
      }
      throw new Error('Invalid response format');
    }
  },
  {
    name: 'MyMemory Translate',
    translate: async (text) => {
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=zh|en`;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (data && data.responseData && data.responseData.translatedText) {
        return data.responseData.translatedText;
      }
      throw new Error('Invalid response format');
    }
  },
  {
    name: 'LibreTranslate',
    translate: async (text) => {
      // 使用公共的LibreTranslate实例
      const url = 'https://libretranslate.de/translate';
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          q: text,
          source: 'zh',
          target: 'en',
          format: 'text'
        })
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (data && data.translatedText) {
        return data.translatedText;
      }
      throw new Error('Invalid response format');
    }
  },
  {
    name: '百度翻译（网页版）',
    translate: async (text) => {
      // 百度翻译网页版接口（可能不稳定，但国内可访问）
      try {
        // 方法1：尝试使用transapi接口
        const url1 = `https://fanyi.baidu.com/transapi?from=zh&to=en&query=${encodeURIComponent(text)}`;
        const response1 = await fetch(url1);
        if (response1.ok) {
          const data1 = await response1.json();
          if (data1 && data1.trans_result && data1.trans_result.data && data1.trans_result.data[0]) {
            return data1.trans_result.data[0].dst;
          }
        }
      } catch (e) {
        debugLog('百度翻译方法1失败，尝试方法2');
      }
      
      // 方法2：使用v2transapi接口
      const url2 = `https://fanyi.baidu.com/v2transapi?from=zh&to=en&query=${encodeURIComponent(text)}`;
      const response2 = await fetch(url2);
      if (!response2.ok) throw new Error(`HTTP ${response2.status}`);
      const data2 = await response2.json();
      if (data2 && data2.trans_result && data2.trans_result.data && data2.trans_result.data[0]) {
        return data2.trans_result.data[0].dst;
      }
      throw new Error('Invalid response format');
    }
  },
  {
    name: '有道翻译（网页版）',
    translate: async (text) => {
      // 有道翻译网页版接口
      const url = `https://fanyi.youdao.com/translate_o?smartresult=dict&smartresult=rule`;
      // 注意：这个接口可能需要token，暂时跳过
      throw new Error('Youdao requires additional authentication');
    }
  },
  {
    name: 'Google Translate（备用域名）',
    translate: async (text) => {
      // 尝试使用不同的Google Translate端点
      const url = `https://translate.google.com/translate_a/single?client=gtx&sl=zh-CN&tl=en&dt=t&q=${encodeURIComponent(text)}`;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      if (data && data[0] && data[0][0] && data[0][0][0]) {
        return data[0][0][0];
      }
      throw new Error('Invalid response format');
    }
  }
];

// 当前使用的API索引
let currentApiIndex = 0;

// 翻译函数（自动切换API）
async function translateText(text) {
  const maxRetries = TRANSLATE_APIS.length;
  let lastError = null;

  debugLog('开始翻译请求，文本长度:', text.length, '文本:', text.substring(0, 50));

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const apiIndex = (currentApiIndex + attempt) % TRANSLATE_APIS.length;
    const api = TRANSLATE_APIS[apiIndex];

    try {
      debugLog(`[尝试 ${attempt + 1}/${maxRetries}] 使用 ${api.name} 翻译...`);
      const result = await Promise.race([
        api.translate(text),
        new Promise((_, reject) => 
          setTimeout(() => reject(new Error('Timeout after 10s')), 10000)
        )
      ]);

      // 如果成功，更新当前API索引
      if (attempt > 0) {
        currentApiIndex = apiIndex;
        debugLog(`✅ 切换到 ${api.name}`);
      }

      debugLog(`✅ 翻译成功 (${api.name}):`, text.substring(0, 30), '→', result.substring(0, 30));
      return { success: true, text: result, api: api.name };
    } catch (error) {
      debugLog(`❌ ${api.name} 翻译失败:`, error.message);
      lastError = error;
      // 继续尝试下一个API
    }
  }

  // 所有API都失败了
  debugLog('❌ 所有翻译API都失败了，最后错误:', lastError?.message);
  return { success: false, error: lastError?.message || 'Translation failed' };
}

// 当前使用的API名称
let currentApiName = TRANSLATE_APIS[0].name;

// 监听来自content script的翻译请求
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  debugLog('收到消息:', message.action);
  
  if (message.action === 'translate') {
    debugLog('翻译请求，文本:', message.text?.substring(0, 50));
    translateText(message.text)
      .then(result => {
        if (result.success && result.api) {
          currentApiName = result.api;
        }
        debugLog('翻译结果:', result.success ? '成功' : '失败', result.api || result.error);
        sendResponse(result);
      })
      .catch(error => {
        debugLog('翻译异常:', error);
        sendResponse({ success: false, error: error.message });
      });
    return true; // 保持消息通道开放
  } else if (message.action === 'getAvailableApis') {
    sendResponse({ 
      apis: TRANSLATE_APIS.map(api => api.name),
      current: currentApiName
    });
  }
  
  return true;
});

// 切换翻译功能开关
async function toggleTranslation() {
  const result = await chrome.storage.sync.get(['enabled']);
  const currentState = result.enabled !== false; // 默认启用
  const newState = !currentState;
  
  await chrome.storage.sync.set({ enabled: newState });
  debugLog('快捷键切换翻译状态:', newState ? '已启用' : '已禁用');
  
  // 通知所有标签页更新状态
  chrome.tabs.query({}, (tabs) => {
    tabs.forEach(tab => {
      chrome.tabs.sendMessage(tab.id, { 
        action: 'updateEnabled', 
        enabled: newState 
      }).catch(() => {
        // 忽略无法发送消息的标签页
      });
    });
  });
  
  // 显示通知
  try {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'data:image/svg+xml;base64,PHN2ZyB3aWR0aD0iNDgiIGhlaWdodD0iNDgiIHZpZXdCb3g9IjAgMCA0OCA0OCIgZmlsbD0ibm9uZSIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48cmVjdCB3aWR0aD0iNDgiIGhlaWdodD0iNDgiIGZpbGw9IiM2NjdlZWEiLz48dGV4dCB4PSIyNCIgeT0iMzAiIGZvbnQtc2l6ZT0iMjQiIGZpbGw9IndoaXRlIiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj7liJvmhI88L3RleHQ+PC9zdmc+',
      title: '中文转英文扩展',
      message: newState ? '翻译功能已启用 ✓' : '翻译功能已禁用 ✗'
    });
  } catch (error) {
    debugLog('通知创建失败:', error);
  }
  
  return newState;
}

// 监听快捷键
chrome.commands.onCommand.addListener((command) => {
  if (command === 'toggle-translation') {
    toggleTranslation();
  }
});

debugLog('Background Script 已加载');

