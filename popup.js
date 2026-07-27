const DEFAULT_DIRECTION = "auto";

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

// ---------- 直接在 popup 里输入文本翻译 ----------

const SPEAKER_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;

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

async function runManualTranslate() {
  const text = manualInput.value.trim();
  if (!text) {
    manualResult.innerHTML = `<div class="manual-result error">请先输入要翻译的文本。</div>`;
    return;
  }

  manualBtn.disabled = true;
  manualResult.innerHTML = `<div class="manual-result loading">翻译中…</div>`;

  const resp = await chrome.runtime.sendMessage({
    type: "CN_API_TRANSLATE",
    text,
    reqType: "selection",
  });

  manualBtn.disabled = false;

  if (!resp || !resp.ok) {
    manualResult.innerHTML = `<div class="manual-result error">翻译失败：${escapeHtml(
      (resp && resp.error) || "未知错误，请检查本地翻译服务是否启动、以及“选项”里的接口地址是否正确。"
    )}</div>`;
    return;
  }

  const phoneticHtml = resp.phonetic
    ? `<div class="manual-phonetic">/${escapeHtml(resp.phonetic)}/</div>`
    : "";
  const showTranslationSpeaker = resp.target === "en" && resp.translation;

  manualResult.innerHTML = `
    <div class="manual-result">
      ${phoneticHtml}
      <div class="manual-translation-row">
        <span>${escapeHtml(resp.translation || "")}</span>
        ${showTranslationSpeaker ? `<button class="speak-btn" id="manual-speak-btn" title="朗读译文">${SPEAKER_SVG}</button>` : ""}
      </div>
    </div>
  `;

  document.getElementById("manual-speak-btn")?.addEventListener("click", async () => {
    const cfg = await chrome.storage.sync.get({ accent: "en-GB" });
    speakText(resp.translation, cfg.accent || "en-GB");
  });
}

manualBtn.addEventListener("click", runManualTranslate);

manualInput.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
    e.preventDefault();
    runManualTranslate();
  }
});
