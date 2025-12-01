// 中文实时转英文扩展 - Content Script (精细化版本)

(function() {
  'use strict';

  // 调试模式开关（设置为false可关闭调试日志）
  const DEBUG = true;

  // 调试日志函数
  function debugLog(...args) {
    if (DEBUG) {
      console.log('[中文转英文扩展]', ...args);
    }
  }

  // 配置项
  const CONFIG = {
    translateDelay: 800, // 翻译延迟（毫秒），等待用户输入完成
    cacheSize: 100, // 翻译缓存大小
    minLength: 1, // 最小翻译长度
    maxLength: 500, // 最大翻译长度
    sentenceEndings: /[。！？.!?]\s*$/, // 句子结束标记
  };

  let isEnabled = true;
  let isTranslating = false;
  let translationCache = new Map(); // 翻译缓存
  let translationStats = { total: 0, cached: 0, failed: 0 }; // 翻译统计

  debugLog('Content Script 已加载');

  // 从存储中加载设置
  chrome.storage.sync.get(['enabled', 'translateDelay'], (result) => {
    isEnabled = result.enabled !== false; // 默认启用
    if (result.translateDelay) {
      CONFIG.translateDelay = result.translateDelay;
    }
    debugLog('扩展状态已加载:', isEnabled ? '已启用' : '已禁用', '延迟:', CONFIG.translateDelay);
  });

  // 监听设置变化
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (changes.enabled) {
      isEnabled = changes.enabled.newValue;
      debugLog('扩展状态已更新:', isEnabled ? '已启用' : '已禁用');
    }
    if (changes.translateDelay) {
      CONFIG.translateDelay = changes.translateDelay.newValue;
      debugLog('翻译延迟已更新:', CONFIG.translateDelay);
    }
  });

  // 监听来自popup的消息
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.action === 'updateEnabled') {
      isEnabled = message.enabled;
      debugLog('收到popup消息，状态更新为:', isEnabled ? '已启用' : '已禁用');
      sendResponse({ success: true });
    } else if (message.action === 'getStats') {
      sendResponse({ stats: translationStats });
    }
    return true;
  });

  // 检测是否为中文字符
  function isChinese(text) {
    return /[\u4e00-\u9fa5]/.test(text);
  }

  // 生成缓存键
  function getCacheKey(text) {
    return text.trim();
  }

  // 翻译中文到英文（带缓存，通过background script代理）
  async function translateToEnglish(text) {
    if (!isChinese(text)) {
      debugLog('文本不包含中文，跳过翻译:', text);
      return text;
    }

    // 检查长度限制
    if (text.length < CONFIG.minLength) {
      return text;
    }
    if (text.length > CONFIG.maxLength) {
      debugLog('文本过长，截取前', CONFIG.maxLength, '个字符');
      text = text.substring(0, CONFIG.maxLength);
    }

    // 检查缓存
    const cacheKey = getCacheKey(text);
    if (translationCache.has(cacheKey)) {
      translationStats.cached++;
      const cached = translationCache.get(cacheKey);
      debugLog('使用缓存翻译:', text, '→', cached);
      return cached;
    }

    debugLog('开始翻译:', text);
    translationStats.total++;
    
    try {
      // 通过background script代理翻译请求（绕过CORS）
      const result = await new Promise((resolve, reject) => {
        chrome.runtime.sendMessage(
          { action: 'translate', text: text },
          (response) => {
            if (chrome.runtime.lastError) {
              reject(new Error(chrome.runtime.lastError.message));
            } else if (response && response.success) {
              resolve(response.text);
            } else {
              reject(new Error(response?.error || 'Translation failed'));
            }
          }
        );
      });

      // 存入缓存
      if (translationCache.size >= CONFIG.cacheSize) {
        // 删除最旧的缓存（FIFO）
        const firstKey = translationCache.keys().next().value;
        translationCache.delete(firstKey);
      }
      translationCache.set(cacheKey, result);
      
      debugLog('翻译成功:', text, '→', result);
      return result;
    } catch (error) {
      console.error('[中文转英文扩展] 翻译错误:', error);
      debugLog('翻译失败，返回原文');
      translationStats.failed++;
      return text;
    }
  }

  // 显示翻译状态提示
  function showTranslationStatus(element, status) {
    // 移除旧的状态提示
    const existing = element.parentElement?.querySelector('.translation-status');
    if (existing) {
      existing.remove();
    }

    if (status === 'translating') {
      const statusEl = document.createElement('div');
      statusEl.className = 'translation-status';
      statusEl.textContent = '翻译中...';
      statusEl.style.cssText = `
        position: absolute;
        right: 8px;
        top: 50%;
        transform: translateY(-50%);
        background: rgba(102, 126, 234, 0.9);
        color: white;
        padding: 4px 8px;
        border-radius: 4px;
        font-size: 12px;
        z-index: 10000;
        pointer-events: none;
      `;
      
      const parent = element.parentElement;
      if (parent && getComputedStyle(parent).position === 'static') {
        parent.style.position = 'relative';
      }
      if (parent) {
        parent.appendChild(statusEl);
      }
      
      return statusEl;
    }
  }

  // 智能提取需要翻译的文本
  function extractTextToTranslate(element) {
    const currentValue = element.value || element.textContent || '';
    const cursorPos = element.selectionStart !== undefined ? element.selectionStart : currentValue.length;
    
    // 获取光标前的文本
    const textBeforeCursor = currentValue.substring(0, cursorPos);
    
    // 如果光标前的文本没有中文，不翻译
    if (!isChinese(textBeforeCursor)) {
      return null;
    }
    
    // 提取需要翻译的中文部分
    // 策略：找到光标前最后一个非中文字符的位置，或者从开头开始
    let startPos = 0;
    for (let i = cursorPos - 1; i >= 0; i--) {
      if (!isChinese(currentValue[i])) {
        startPos = i + 1;
        break;
      }
    }
    
    const textToTranslate = textBeforeCursor.substring(startPos);
    
    // 如果提取的文本为空或没有中文，不翻译
    if (!textToTranslate || !isChinese(textToTranslate)) {
      return null;
    }
    
    // 检查是否已经翻译过（简单检查：如果文本以英文开头，可能已经翻译过）
    // 这里简化处理，直接翻译光标前的所有中文
    return {
      text: textToTranslate,
      startPos: startPos,
      endPos: cursorPos,
      fullText: textBeforeCursor,
      cursorPos: cursorPos
    };
  }

  // 处理输入框输入（精细化实时转换）
  function handleRealTimeInput(event) {
    if (!isEnabled) {
      debugLog('扩展已禁用，跳过处理');
      return;
    }
    
    if (isTranslating) {
      debugLog('正在翻译中，跳过本次输入');
      return;
    }

    const target = event.target;
    const currentValue = target.value || target.textContent || '';
    const previousValue = target._previousValue || '';
    
    // 保存当前值作为下次的previousValue
    target._previousValue = currentValue;
    
    debugLog('检测到输入:', {
      tagName: target.tagName,
      currentLength: currentValue.length,
      previousLength: previousValue.length,
      hasChinese: isChinese(currentValue)
    });

    // 清除之前的延迟
    clearTimeout(target._translateTimeout);
    
    // 显示翻译状态
    const statusEl = showTranslationStatus(target, 'translating');
    
    // 延迟执行，等待用户输入完成
    target._translateTimeout = setTimeout(async () => {
      // 重新获取当前值（因为延迟期间可能已经变化）
      const currentValue = target.value || target.textContent || '';
      
      // 如果当前值不包含中文，不翻译
      if (!isChinese(currentValue)) {
        if (statusEl) statusEl.remove();
        debugLog('当前文本不包含中文，无需翻译');
        return;
      }
      
      // 提取需要翻译的文本
      const translateInfo = extractTextToTranslate(target);
      
      if (!translateInfo) {
        if (statusEl) statusEl.remove();
        debugLog('无法提取翻译文本');
        return;
      }

      debugLog('准备翻译:', {
        text: translateInfo.text,
        startPos: translateInfo.startPos,
        endPos: translateInfo.endPos
      });
      
      isTranslating = true;
      try {
        const translated = await translateToEnglish(translateInfo.text);
        
        if (translated && translated !== translateInfo.text) {
          // 重新获取当前值（翻译期间可能已经变化）
          const finalValue = target.value || target.textContent || '';
          const finalCursorPos = target.selectionStart !== undefined ? target.selectionStart : finalValue.length;
          
          // 重新计算位置（因为值可能已经变化）
          const textBeforeCursor = finalValue.substring(0, finalCursorPos);
          
          // 找到需要替换的中文部分
          let replaceStart = translateInfo.startPos;
          let replaceEnd = translateInfo.endPos;
          
          // 如果光标位置变化了，重新计算
          if (finalCursorPos !== translateInfo.cursorPos) {
            // 从光标位置向前查找中文
            for (let i = finalCursorPos - 1; i >= 0; i--) {
              if (!isChinese(finalValue[i])) {
                replaceStart = i + 1;
                break;
              }
            }
            replaceEnd = finalCursorPos;
          }
          
          // 构建新文本：原文前部分 + 翻译结果 + 原文后部分
          const beforeText = finalValue.substring(0, replaceStart);
          const afterText = finalValue.substring(replaceEnd);
          const newValue = beforeText + translated + afterText;
          
          // 计算新的光标位置
          const newCursorPos = replaceStart + translated.length;
          
          debugLog('替换文本:', {
            original: translateInfo.text,
            translated: translated,
            startPos: replaceStart,
            endPos: replaceEnd,
            newCursorPos: newCursorPos
          });
          
          if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') {
            target.value = newValue;
            // 设置光标位置
            target.setSelectionRange(newCursorPos, newCursorPos);
          } else {
            target.textContent = newValue;
            target.innerText = newValue;
          }
          
          // 更新previousValue
          target._previousValue = newValue;
          
          // 触发input事件以确保其他脚本也能检测到变化
          const inputEvent = new Event('input', { bubbles: true });
          target.dispatchEvent(inputEvent);
          
          debugLog('文本替换完成');
        } else {
          debugLog('翻译结果与原文相同，不进行替换');
        }
      } catch (error) {
        console.error('[中文转英文扩展] 处理输入时出错:', error);
      } finally {
        isTranslating = false;
        if (statusEl) statusEl.remove();
      }
    }, CONFIG.translateDelay);
  }

  // 监听所有输入框
  function setupInputListeners() {
    // 监听更多类型的输入框
    const selectors = [
      'input[type="text"]',
      'input[type="search"]',
      'input[type="email"]',
      'input[type="url"]',
      'input:not([type])', // 没有type属性的input，默认为text
      'textarea',
      '[contenteditable="true"]',
      '[contenteditable=""]' // 空字符串也表示可编辑
    ];
    
    const inputs = document.querySelectorAll(selectors.join(', '));
    debugLog('找到输入框数量:', inputs.length);
    
    inputs.forEach(input => {
      if (!input.dataset.translateListener) {
        input.dataset.translateListener = 'true';
        
        // 初始化previousValue
        input._previousValue = input.value || input.textContent || '';
        
        // 监听输入事件
        input.addEventListener('input', handleRealTimeInput);
        
        // 监听中文输入法事件（composition事件）
        input.addEventListener('compositionstart', () => {
          debugLog('中文输入法开始');
          input._isComposing = true;
        });
        
        input.addEventListener('compositionupdate', (e) => {
          debugLog('中文输入法更新:', e.data);
        });
        
        input.addEventListener('compositionend', (e) => {
          debugLog('中文输入法结束:', e.data);
          input._isComposing = false;
          // compositionend后触发一次翻译
          setTimeout(() => {
            handleRealTimeInput({ target: input });
          }, 100);
        });
        
        // 监听粘贴事件
        input.addEventListener('paste', () => {
          setTimeout(() => {
            handleRealTimeInput({ target: input });
          }, 100);
        });
        
        debugLog('已为输入框添加监听器:', input.tagName, input.type || 'contenteditable');
      }
    });
  }

  // 初始设置
  setupInputListeners();

  // 使用MutationObserver监听新添加的输入框
  const observer = new MutationObserver((mutations) => {
    let shouldUpdate = false;
    mutations.forEach(mutation => {
      mutation.addedNodes.forEach(node => {
        if (node.nodeType === 1) { // Element node
          // 检查是否是输入框
          if (node.matches && (
            node.matches('input, textarea, [contenteditable]') ||
            node.querySelector('input, textarea, [contenteditable]')
          )) {
            shouldUpdate = true;
          }
        }
      });
    });
    
    if (shouldUpdate) {
      debugLog('检测到DOM变化，重新设置输入框监听器');
      setupInputListeners();
    }
  });

  observer.observe(document.body, {
    childList: true,
    subtree: true
  });

  // 页面加载完成后再次设置
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setupInputListeners);
  } else {
    setupInputListeners();
  }
})();
