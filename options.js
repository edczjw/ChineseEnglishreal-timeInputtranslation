const skipSensitivePaths = document.getElementById('skipSensitivePaths');
const pathList = document.getElementById('pathList');
const pathEmpty = document.getElementById('pathEmpty');
const glossarySource = document.getElementById('glossarySource');
const glossaryTarget = document.getElementById('glossaryTarget');
const addGlossaryBtn = document.getElementById('addGlossaryBtn');
const glossaryList = document.getElementById('glossaryList');
const glossaryEmpty = document.getElementById('glossaryEmpty');
const exportBtn = document.getElementById('exportBtn');
const importInput = document.getElementById('importInput');
const feedbackText = document.getElementById('feedbackText');

function setFeedback(message) {
  feedbackText.textContent = message || '';
}

function renderPaths(disabledPaths) {
  pathList.innerHTML = '';
  pathEmpty.hidden = disabledPaths.length > 0;
  disabledPaths.forEach((item) => {
    const li = document.createElement('li');
    const text = document.createElement('span');
    text.textContent = item;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '恢复';
    button.addEventListener('click', async () => {
      const next = disabledPaths.filter((path) => path !== item);
      await chrome.storage.local.set({ disabledPaths: next });
      renderPaths(next);
      setFeedback('已恢复该页面');
    });
    li.appendChild(text);
    li.appendChild(button);
    pathList.appendChild(li);
  });
}

function renderGlossary(glossary) {
  glossaryList.innerHTML = '';
  glossaryEmpty.hidden = glossary.length > 0;
  glossary.forEach((item, index) => {
    const li = document.createElement('li');
    const text = document.createElement('span');
    text.textContent = item.target ? item.source + ' → ' + item.target : item.source + ' → 保持原文';
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '删除';
    button.addEventListener('click', async () => {
      const next = glossary.filter((_, i) => i !== index);
      await chrome.storage.local.set({ glossary: next });
      renderGlossary(next);
      setFeedback('已删除术语');
    });
    li.appendChild(text);
    li.appendChild(button);
    glossaryList.appendChild(li);
  });
}

async function load() {
  const sync = await chrome.storage.sync.get(['skipSensitivePaths']);
  const local = await chrome.storage.local.get(['disabledPaths', 'glossary']);
  skipSensitivePaths.checked = sync.skipSensitivePaths !== false;
  renderPaths(local.disabledPaths || []);
  renderGlossary(local.glossary || []);
}

skipSensitivePaths.addEventListener('change', async (event) => {
  await chrome.storage.sync.set({ skipSensitivePaths: event.target.checked });
  setFeedback(event.target.checked ? '已开启自动跳过' : '已关闭自动跳过');
});

addGlossaryBtn.addEventListener('click', async () => {
  const source = glossarySource.value.trim();
  const target = glossaryTarget.value.trim();
  if (!source) {
    setFeedback('请填写原文');
    return;
  }

  const stored = await chrome.storage.local.get(['glossary']);
  const glossary = Array.isArray(stored.glossary) ? stored.glossary.slice() : [];
  const index = glossary.findIndex((item) => item.source === source);
  const entry = { source, target };
  if (index >= 0) glossary[index] = entry;
  else glossary.push(entry);

  await chrome.storage.local.set({ glossary });
  glossarySource.value = '';
  glossaryTarget.value = '';
  renderGlossary(glossary);
  setFeedback('术语已保存');
});

exportBtn.addEventListener('click', async () => {
  const sync = await chrome.storage.sync.get([
    'enabled',
    'translateDelay',
    'replaceMode',
    'disabledHosts',
    'skipSensitivePaths',
  ]);
  const local = await chrome.storage.local.get(['disabledPaths', 'glossary']);
  const payload = {
    version: 1,
    enabled: sync.enabled === true,
    translateDelay: sync.translateDelay || 800,
    replaceMode: sync.replaceMode || 'preview',
    disabledHosts: sync.disabledHosts || [],
    skipSensitivePaths: sync.skipSensitivePaths !== false,
    disabledPaths: local.disabledPaths || [],
    glossary: local.glossary || [],
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'zh-en-translate-settings.json';
  link.click();
  URL.revokeObjectURL(url);
  setFeedback('设置已导出');
});

importInput.addEventListener('change', async (event) => {
  const file = event.target.files && event.target.files[0];
  event.target.value = '';
  if (!file) return;

  try {
    const payload = JSON.parse(await file.text());
    const sync = {};
    if (typeof payload.enabled === 'boolean') sync.enabled = payload.enabled;
    if (typeof payload.translateDelay === 'number') sync.translateDelay = payload.translateDelay;
    if (payload.replaceMode === 'auto' || payload.replaceMode === 'preview') {
      sync.replaceMode = payload.replaceMode;
    }
    if (Array.isArray(payload.disabledHosts)) sync.disabledHosts = payload.disabledHosts;
    if (typeof payload.skipSensitivePaths === 'boolean') {
      sync.skipSensitivePaths = payload.skipSensitivePaths;
    }
    if (Object.keys(sync).length) await chrome.storage.sync.set(sync);

    const local = {};
    if (Array.isArray(payload.disabledPaths)) local.disabledPaths = payload.disabledPaths;
    if (Array.isArray(payload.glossary)) {
      local.glossary = payload.glossary
        .filter((item) => item && typeof item.source === 'string' && item.source.trim())
        .map((item) => ({
          source: item.source.trim(),
          target: typeof item.target === 'string' ? item.target.trim() : '',
        }));
    }
    if (Object.keys(local).length) await chrome.storage.local.set(local);

    await load();
    setFeedback('设置已导入');
  } catch {
    setFeedback('导入失败，请确认文件是本扩展导出的 JSON');
  }
});

load();
