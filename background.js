// background.js —— Service Worker
// 负责：创建右键菜单、维护配置、统一发起对本地 Laravel API 的请求
// （放在 background 里请求可以避免 content script 里 fetch 遇到的跨域限制）

const DEFAULT_CONFIG = {
  // 你本地 Laravel + Herd 的翻译接口地址，按需在“选项”页里修改
  apiUrl: "https://laravel13.test/api/translate",
  // 请求超时时间（毫秒）—— 整页翻译是一次性的大字符串，模型可能需要更长时间，可适当调大
  timeoutMs: 60000,
  // 朗读发音口音："en-GB" 英式 | "en-US" 美式，默认英式
  accent: "en-GB"
};

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.sync.get(DEFAULT_CONFIG, (cfg) => {
    chrome.storage.sync.set(cfg);
  });

  chrome.contextMenus.create({
    id: "translate-selection",
    title: '翻译 "%s"',
    contexts: ["selection"]
  });

  chrome.contextMenus.create({
    id: "translate-page",
    title: "翻译整个页面为中文",
    contexts: ["page", "selection", "link", "image"]
  });

  chrome.contextMenus.create({
    id: "toggle-sidebar",
    title: "显示 / 隐藏翻译面板",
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
  } else if (info.menuItemId === "toggle-sidebar") {
    chrome.tabs.sendMessage(tab.id, { type: "CN_TOGGLE_SIDEBAR" });
  }
});

// 统一的翻译请求函数：调用本地 Laravel API
// text 始终是「一个纯字符串」：
//   - type === "selection" 时，是选中的原文（可能是一个词、一句话）
//   - type === "page" 时，是整页所有段落用 \n 拼接成的一整段文本
// 期望后端返回： { translation: "...", phonetic: "..."（可选，仅 selection 且是单词/短语时才需要） }
async function requestTranslate(text, options = {}) {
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
        text,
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
    if (!data || typeof data.translation !== "string") {
      throw new Error('接口返回格式不正确，期望 { "translation": "..." }');
    }
    return { ok: true, translation: data.translation, phonetic: data.phonetic || null };
  } catch (err) {
    clearTimeout(timer);
    return { ok: false, error: err.message || String(err) };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "CN_API_TRANSLATE") {
    requestTranslate(msg.text, {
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
