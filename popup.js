const DEFAULT_DIRECTION = "auto";
const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";

function highlightActive(direction) {
  document.querySelectorAll("#direction-seg button").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.value === direction);
  });
}

chrome.storage.sync.get({ direction: DEFAULT_DIRECTION }, (cfg) => {
  highlightActive(cfg.direction);
});

document.querySelectorAll("#direction-seg button").forEach((btn) => {
  btn.addEventListener("click", () => {
    const direction = btn.dataset.value;
    highlightActive(direction);
    chrome.storage.sync.set({ direction });
  });
});

document.getElementById("btn-translate-page").addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id) {
    chrome.tabs.sendMessage(tab.id, { type: "CN_TRANSLATE_PAGE" });
  }
  window.close();
});

document.getElementById("btn-toggle-sidebar").addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab && tab.id) {
    chrome.tabs.sendMessage(tab.id, { type: "CN_TOGGLE_SIDEBAR" });
  }
  window.close();
});

document.getElementById("open-options").addEventListener("click", (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});

// ---------- 模型选择 ----------

const modelSelect = document.getElementById("model-select");
const modelStatus = document.getElementById("model-status");
const refreshModelBtn = document.getElementById("btn-refresh-model");

function setModelStatus(text, isError) {
  modelStatus.textContent = text || "";
  modelStatus.classList.toggle("error", !!isError);
}

// 用当前已保存的 model 值先渲染一个选项，避免下拉框在拉取完成前是空的
function renderModelOptions(models, selected) {
  modelSelect.innerHTML = "";
  const list = [...models];
  if (selected && !list.includes(selected)) list.unshift(selected);

  if (list.length === 0) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "（未获取到模型，点击右侧刷新）";
    modelSelect.appendChild(opt);
    return;
  }

  for (const name of list) {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name;
    modelSelect.appendChild(opt);
  }

  // 用 select.value 强制生效一次，保证下拉框默认选中的一定是“选项”页里保存的那个模型，
  // 不会因为异步刷新顺序、或者上面 option.selected 的判断被覆盖掉
  if (selected) modelSelect.value = selected;
}

async function refreshModelList(selected) {
  refreshModelBtn.disabled = true;
  refreshModelBtn.classList.add("spinning");
  setModelStatus("正在拉取模型列表…", false);

  const cfg = await chrome.storage.sync.get({ ollamaUrl: DEFAULT_OLLAMA_URL });
  const resp = await chrome.runtime.sendMessage({
    type: "CN_LIST_OLLAMA_MODELS",
    ollamaUrl: cfg.ollamaUrl,
  });

  refreshModelBtn.disabled = false;
  refreshModelBtn.classList.remove("spinning");

  if (!resp || !resp.ok) {
    setModelStatus(`获取失败：${(resp && resp.error) || "未知错误"}`, true);
    renderModelOptions([], selected);
    return;
  }

  renderModelOptions(resp.models, selected);
  setModelStatus(resp.models.length ? `已找到 ${resp.models.length} 个模型` : "未找到任何已安装的模型", !resp.models.length);
}

async function initModelSelect() {
  // 用和 options.js / background.js 相同的 CN_GET_CONFIG 读取，确保拿到的是“选项”页里实际保存的那个模型
  const cfg = await chrome.runtime.sendMessage({ type: "CN_GET_CONFIG" });
  const savedModel = (cfg && cfg.model) || "";
  renderModelOptions(savedModel ? [savedModel] : [], savedModel);
  refreshModelList(savedModel);
}

modelSelect.addEventListener("change", () => {
  chrome.storage.sync.set({ model: modelSelect.value });
});

refreshModelBtn.addEventListener("click", () => {
  refreshModelList(modelSelect.value);
});

initModelSelect();

// ---------- 直接在 popup 里输入文本翻译 ----------

const SPEAKER_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
const COPY_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;
const CHECK_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>`;

const manualInput = document.getElementById("manual-input");
const manualBtn = document.getElementById("btn-manual-translate");
const manualResult = document.getElementById("manual-result");

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str;
  return div.innerHTML;
}

function speakText(text, lang) {
  try {
    if (!("speechSynthesis" in window) || !text) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = lang || "en-GB";
    utterance.rate = 0.95;
    window.speechSynthesis.speak(utterance);
  } catch (e) {
    console.warn("[网页译中] 朗读失败：", e);
  }
}

// 结果渲染完之后加个 flash class 触发高亮动画，动画结束后自动移除（不影响常驻底色）
function flashResultBox(box) {
  box.classList.remove("flash");
  // 强制 reflow，确保重新添加 class 时动画能再次触发
  void box.offsetWidth;
  box.classList.add("flash");
  box.addEventListener(
      "animationend",
      () => box.classList.remove("flash"),
      { once: true }
  );
}

// 把“翻译结果渲染到 manual-result”这段逻辑抽出来，
// 这样无论是刚翻译完调用，还是 popup 重新打开后从缓存里恢复调用，都能复用同一份渲染代码。
// options.flash 控制是否播放高亮动画：刚翻译完要有动画反馈，恢复历史结果则不需要动画。
function renderManualResult(resp, options = {}) {
  const { flash = true } = options;

  if (!resp || !resp.ok) {
    manualResult.innerHTML = `<div class="result-box error">翻译失败：${escapeHtml(
        (resp && resp.error) || "未知错误，请检查本地翻译服务是否启动、以及“选项”里的接口地址是否正确。"
    )}</div>`;
    if (flash) flashResultBox(manualResult.querySelector(".result-box"));
    return;
  }

  const phoneticHtml = resp.phonetic
      ? `<div class="manual-phonetic">/${escapeHtml(resp.phonetic)}/</div>`
      : "";
  const showTranslationSpeaker = resp.target === "en" && resp.translation;

  manualResult.innerHTML = `
    <div class="result-box success">
      ${phoneticHtml}
      <div class="manual-translation-row">
        <span>${escapeHtml(resp.translation || "")}</span>
        <button class="action-btn" id="manual-copy-btn" title="复制译文">${COPY_SVG}</button>
        ${showTranslationSpeaker ? `<button class="action-btn" id="manual-speak-btn" title="朗读译文">${SPEAKER_SVG}</button>` : ""}
      </div>
    </div>
  `;

  if (flash) flashResultBox(manualResult.querySelector(".result-box"));

  const copyBtn = document.getElementById("manual-copy-btn");
  copyBtn?.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(resp.translation || "");
      copyBtn.innerHTML = CHECK_SVG;
      copyBtn.classList.add("copied");
      copyBtn.title = "已复制";
      setTimeout(() => {
        copyBtn.innerHTML = COPY_SVG;
        copyBtn.classList.remove("copied");
        copyBtn.title = "复制译文";
      }, 1200);
    } catch (e) {
      console.warn("[网页译中] 复制失败：", e);
    }
  });

  document.getElementById("manual-speak-btn")?.addEventListener("click", async () => {
    const cfg = await chrome.storage.sync.get({ accent: "en-GB" });
    speakText(resp.translation, cfg.accent || "en-GB");
  });
}

async function runManualTranslate() {
  const text = manualInput.value.trim();
  if (!text) {
    manualResult.innerHTML = `<div class="result-box error">请先输入要翻译的文本。</div>`;
    return;
  }

  manualBtn.disabled = true;
  manualBtn.classList.add("loading");
  const originalBtnText = manualBtn.textContent;
  manualBtn.innerHTML = `<span class="btn-spinner"></span>翻译中…`;
  manualResult.innerHTML = `<div class="result-box loading"><span class="spinner"></span>翻译中，请稍候…</div>`;

  const resp = await chrome.runtime.sendMessage({
    type: "CN_API_TRANSLATE",
    text,
    reqType: "selection",
  });

  manualBtn.disabled = false;
  manualBtn.classList.remove("loading");
  manualBtn.textContent = originalBtnText;
  renderManualResult(resp, { flash: true });
}

manualBtn.addEventListener("click", runManualTranslate);

// popup 每次打开都是全新状态：如果上一次是因为切窗口导致 popup 被销毁、
// 翻译请求在后台悄悄跑完了，这里就把那个结果找回来直接展示，
// 避免用户重新输入一遍、也避免服务端那次请求的结果被白白浪费。
async function restoreLastManualResult() {
  const { lastManualTranslate } = await chrome.storage.local.get("lastManualTranslate");
  if (!lastManualTranslate) return;

  const { inputText, result, ts } = lastManualTranslate;
  // 超过 5 分钟的结果就不自动带出来了，避免用户困惑“这是刚才的还是很久以前的”
  const FIVE_MINUTES = 5 * 60 * 1000;
  if (!inputText || !result || Date.now() - ts > FIVE_MINUTES) return;

  manualInput.value = inputText;
  renderManualResult(result, { flash: false });
}

restoreLastManualResult();

manualInput.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    e.preventDefault();
    runManualTranslate();
  }
});