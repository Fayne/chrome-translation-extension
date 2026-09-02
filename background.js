// background.js —— Service Worker
// 负责：创建右键菜单、维护配置、统一发起对本地 Laravel API 的请求
// （放在 background 里请求可以避免 content script 里 fetch 遇到的跨域限制）

const DEFAULT_CONFIG = {
  // 你本地 Laravel + Herd 的翻译接口地址，按需在“选项”页里修改
  apiUrl: "https://laravel13.test/api/translate",
  // 请求超时时间（毫秒）—— 整页翻译是一次性的大字符串，模型可能需要更长时间，可适当调大
  timeoutMs: 60000,
  // 朗读发音口音："en-GB" 英式 | "en-US" 美式，默认英式
  accent: "en-GB",
  // Ollama 服务地址，仅用于在“选项”页拉取可用模型列表
  ollamaUrl: "http://127.0.0.1:11434",
  // 当前选中的 Ollama 模型名（例如 qwen2.5:7b），会作为 model 字段一起发给后端
  model: "",
  // 翻译方向："auto" 自动检测 | "en2zh" 英译中 | "zh2en" 中译英
  direction: "auto"
};

// 简单判断一段文字是否以中文为主，用于 direction === "auto" 时决定翻译方向
function isMostlyChinese(text) {
  const chineseChars = (text.match(/[\u4e00-\u9fff]/g) || []).length;
  const letterChars = (text.match(/[a-zA-Z]/g) || []).length;
  return chineseChars > letterChars;
}

// 根据配置里的 direction 和实际文本内容，得出 source / target 语言代码
function resolveLangPair(text, direction) {
  if (direction === "zh2en") return { source: "zh-CN", target: "en" };
  if (direction === "en2zh") return { source: "en", target: "zh-CN" };
  // auto：按文本内容自动判断
  return isMostlyChinese(text)
    ? { source: "zh-CN", target: "en" }
    : { source: "en", target: "zh-CN" };
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.sync.get(DEFAULT_CONFIG, (cfg) => {
    chrome.storage.sync.set(cfg);
  });

  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: "translate-selection",
      title: '翻译 "%s"',
      contexts: ["selection"]
    });

    chrome.contextMenus.create({
      id: "translate-page",
      title: "翻译整个页面（按当前方向设置）",
      contexts: ["page", "selection", "link", "image"]
    });

    chrome.contextMenus.create({
      id: "toggle-sidebar",
      title: "显示 / 隐藏翻译面板",
      contexts: ["page", "selection", "link", "image"]
    });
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
// 本函数额外把这次翻译解析出的 target（"en" | "zh-CN"）也一起返回给调用方，
// 方便 content.js 判断译文是不是英文，从而决定要不要显示朗读按钮
async function requestTranslate(text, options = {}) {
  const cfg = await new Promise((resolve) =>
    chrome.storage.sync.get(DEFAULT_CONFIG, resolve)
  );

  const { source, target } = resolveLangPair(text, cfg.direction || "auto");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);

  try {
    const res = await fetch(cfg.apiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Accept": "application/json" },
      body: JSON.stringify({
        text,
        type: options.type || "page", // "page" | "selection"
        source,
        target,
        model: cfg.model || undefined // Ollama 模型名，后端可据此决定调用哪个模型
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
    return { ok: true, translation: data.translation, phonetic: data.phonetic || null, target };
  } catch (err) {
    clearTimeout(timer);
    return { ok: false, error: err.message || String(err) };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === "CN_API_TRANSLATE") {
    requestTranslate(msg.text, {
      type: msg.reqType,
    }).then((result) => {
      // 无论 popup 是否还在（切窗口导致 popup 被销毁也一样），
      // 先把这次“手动输入翻译”的结果落盘，popup 下次打开时可以直接读到，
      // 不会因为 popup 提前关闭就让这次请求的结果白白丢掉。
      if (msg.reqType === "selection") {
        chrome.storage.local.set({
          lastManualTranslate: { inputText: msg.text, result, ts: Date.now() },
        });
      }
      // popup 如果已经被销毁，这里 sendResponse 会静默失败或抛出，
      // 用 try/catch 兜底，不影响上面落盘的逻辑已经执行完毕。
      try {
        sendResponse(result);
      } catch (e) {
        // popup 已关闭，忽略即可
      }
    });
    return true; // 异步响应
  }

  if (msg.type === "CN_GET_CONFIG") {
    chrome.storage.sync.get(DEFAULT_CONFIG, (cfg) => sendResponse(cfg));
    return true;
  }

  if (msg.type === "CN_LIST_OLLAMA_MODELS") {
    fetchOllamaModels(msg.ollamaUrl).then(sendResponse);
    return true; // 异步响应
  }
});

// 直接向本机 Ollama 服务请求模型列表（GET /api/tags），用于“选项”页里的下拉刷新
async function fetchOllamaModels(ollamaUrl) {
  try {
    const base = (ollamaUrl || "http://127.0.0.1:11434").replace(/\/+$/, "");
    const res = await fetch(`${base}/api/tags`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const models = (data.models || []).map((m) => m.name).filter(Boolean);
    return { ok: true, models };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
}
