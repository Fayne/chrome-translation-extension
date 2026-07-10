// background.js —— Service Worker
// 负责：创建右键菜单、维护配置、统一发起对本地 Laravel API 的请求
// （放在 background 里请求可以避免 content script 里 fetch 遇到的跨域限制）

const DEFAULT_CONFIG = {
  // 你本地 Laravel + Herd 的翻译接口地址，按需在“选项”页里修改
  apiUrl: "https://laravel13.test/api/translate",
  // 页面批量翻译时，同一时刻允许多少个请求并发（Ollama 一般建议 1，避免把本地模型打满）
  concurrency: 1,
  // 每次请求最多打包多少段文本
  batchSize: 20,
  // 请求超时时间（毫秒）
  timeoutMs: 30000
};

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.sync.get(DEFAULT_CONFIG, (cfg) => {
    chrome.storage.sync.set(cfg);
  });

  chrome.contextMenus.create({
    id: "translate-selection",
    title: '翻译 "%s" 并显示音标',
    contexts: ["selection"]
  });

  chrome.contextMenus.create({
    id: "translate-page",
    title: "翻译整个页面为中文",
    contexts: ["page", "selection", "link", "image"]
  });

  chrome.contextMenus.create({
    id: "toggle-original",
    title: "切换显示 / 隐藏原文",
    contexts: ["page", "selection", "link", "image"]
  });
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (!tab || !tab.id) return;

  if (info.menuItemId === "translate-selection") {
    chrome.tabs.sendMessage(tab.id, {
      type: "CN_TRANSLATE_SELECTION",
      text: info.selectionText || ""
    });
  } else if (info.menuItemId === "translate-page") {
    chrome.tabs.sendMessage(tab.id, { type: "CN_TRANSLATE_PAGE" });
  } else if (info.menuItemId === "toggle-original") {
    chrome.tabs.sendMessage(tab.id, { type: "CN_TOGGLE_ORIGINAL" });
  }
});

// 统一的翻译请求函数：调用本地 Laravel API
async function requestTranslate(items, options = {}) {
  const cfg = await new Promise((resolve) =>
    chrome.storage.sync.get(DEFAULT_CONFIG, resolve)
  );

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);

  try {
    const res = await fetch(cfg.apiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({
        items, // [{ text: "..." }, ...]
        type: options.type || "page", // "page" | "selection"
        needPhonetic: !!options.needPhonetic,
        target: "zh-CN"
      }),
      signal: controller.signal
    });

    clearTimeout(timer);

    if (!res.ok) {
      const bodyText = await res.text().catch(() => "");
      throw new Error(`HTTP ${res.status}: ${bodyText.slice(0, 200)}`);
    }

    const data = await res.json();
    // 期望后端返回结构： { results: [ { text, translation, phonetic }, ... ] }
    if (!data || !Array.isArray(data.results)) {
      throw new Error("接口返回格式不正确，期望 { results: [...] }");
    }
    return { ok: true, results: data.results };
  } catch (err) {
    clearTimeout(timer);
    return { ok: false, error: err.message || String(err) };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "CN_API_TRANSLATE") {
    requestTranslate(msg.items, {
      type: msg.reqType,
      needPhonetic: msg.needPhonetic
    }).then(sendResponse);
    return true; // 异步响应
  }

  if (msg.type === "CN_GET_CONFIG") {
    chrome.storage.sync.get(DEFAULT_CONFIG, (cfg) => sendResponse(cfg));
    return true;
  }
});
