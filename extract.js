// 从光标前取出当前句。content script 与 Node 测试共用。

function isChinese(text) {
  return /[\u4e00-\u9fff]/.test(text);
}

function extractSegment(text, cursorPos, options) {
  const minLength = (options && options.minLength) || 1;
  const maxLength = (options && options.maxLength) || 500;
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
  if (!segment || segment.length < minLength || !isChinese(segment)) {
    return null;
  }

  return {
    text: segment.length > maxLength ? segment.slice(0, maxLength) : segment,
    start,
    end: start + Math.min(segment.length, maxLength),
    cursorPos: safeCursor,
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { isChinese, extractSegment };
}
