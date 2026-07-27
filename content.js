// content.js —— 注入到每个页面
// 功能：
//  1. 整页翻译：提取纯文字（按可视段落用换行符拼接成一个字符串），一次性发给后端翻译，
//     结果在右侧翻译面板里展示，不回填到原 DOM 里
//  2. 选中文字后右键翻译，弹出小卡片显示：原文 / 译文 / 音标

(() => {
  if (window.__cnTranslatorInjected) return;
  window.__cnTranslatorInjected = true;

  const BLOCK_TAGS = new Set([
    "P", "LI", "H1", "H2", "H3", "H4", "H5", "H6",
    "TD", "TH", "BLOCKQUOTE", "FIGCAPTION", "DD", "DT",
    "SUMMARY", "CAPTION", "LABEL"
  ]);
  const SKIP_TAGS = new Set([
    "SCRIPT", "STYLE", "NOSCRIPT", "TEXTAREA", "INPUT", "SELECT",
    "OPTION", "CODE", "PRE", "SVG", "CANVAS", "IFRAME"
  ]);

  // ---------- 与 background 通信 ----------
  // text 是一个纯字符串（选词翻译时是选中内容；整页翻译时是拼接好的一整段文字）
  function apiTranslate(text, reqType) {
    return chrome.runtime.sendMessage({
      type: "CN_API_TRANSLATE",
      text,
      reqType,
    });
  }

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
  }

  // ---------- 选词翻译弹层 ----------
  let selectionPopup = null;

  function removeSelectionPopup() {
    if (selectionPopup) {
      selectionPopup.remove();
      selectionPopup = null;
    }
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  }

  function isLikelyWordOrShortPhrase(text) {
    const words = text.trim().split(/\s+/).filter(Boolean);
    return words.length > 0 && words.length <= 4;
  }

  function showSelectionPopup(originalText, state) {
    removeSelectionPopup();

    const sel = window.getSelection();
    let rect = { top: 100, left: 100, bottom: 120, width: 0 };
    if (sel && sel.rangeCount > 0) {
      const range = sel.getRangeAt(0);
      const rects = range.getClientRects();
      if (rects.length > 0) rect = rects[rects.length - 1];
    }

    const popup = document.createElement("div");
    popup.className = "cn-translator-popup";
    popup.style.top = `${window.scrollY + rect.bottom + 8}px`;
    popup.style.left = `${window.scrollX + rect.left}px`;

    if (state === "loading") {
      popup.innerHTML = `
        <div class="cn-translator-popup-header">
          <span class="cn-translator-original">${escapeHtml(originalText)}</span>
          <button class="cn-translator-close">×</button>
        </div>
        <div class="cn-translator-body cn-translator-loading">翻译中…</div>
      `;
    }

    document.body.appendChild(popup);
    popup.querySelector(".cn-translator-close")?.addEventListener("click", removeSelectionPopup);
    selectionPopup = popup;
    return popup;
  }

  const SPEAKER_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;

  // 用浏览器自带的 Web Speech API 朗读，不需要经过后端
  function speakText(text, lang) {
    try {
      if (!("speechSynthesis" in window) || !text) return;
      window.speechSynthesis.cancel(); // 打断上一次还没读完的朗读
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = lang || "en-GB";
      utterance.rate = 0.95;
      window.speechSynthesis.speak(utterance);
    } catch (e) {
      console.warn("[网页译中] 朗读失败：", e);
    }
  }

  function renderSelectionResult(popup, item, error) {
    if (!popup || !popup.isConnected) return;
    if (error) {
      popup.innerHTML = `
        <div class="cn-translator-popup-header">
          <button class="cn-translator-close">×</button>
        </div>
        <div class="cn-translator-body cn-translator-error">翻译失败：${escapeHtml(error)}</div>
      `;
    } else {
      // 原文是英文单词/短语时，后端可能返回音标 —— 这里朗读的是“原文”
      const phoneticHtml = item.phonetic
        ? `<div class="cn-translator-phonetic-row">
             <span class="cn-translator-phonetic">/${escapeHtml(item.phonetic)}/</span>
             <button class="cn-translator-speak-btn cn-translator-speak-original-btn" title="朗读原文">${SPEAKER_SVG}</button>
           </div>`
        : "";
      // 中译英时，译文本身就是英文 —— 这里加一个朗读按钮读“译文”
      const showTranslationSpeaker = item.target === "en" && item.translation;
      popup.innerHTML = `
        <div class="cn-translator-popup-header">
          <span class="cn-translator-original">${escapeHtml(item.text || "")}</span>
          <button class="cn-translator-close">×</button>
        </div>
        ${phoneticHtml}
        <div class="cn-translator-translation-row">
          <div class="cn-translator-body cn-translator-translation">${escapeHtml(item.translation || "")}</div>
          ${showTranslationSpeaker ? `<button class="cn-translator-speak-btn cn-translator-speak-translation-btn" title="朗读译文">${SPEAKER_SVG}</button>` : ""}
        </div>
      `;
      popup.querySelector(".cn-translator-speak-original-btn")?.addEventListener("click", async () => {
        const cfg = await chrome.runtime.sendMessage({ type: "CN_GET_CONFIG" });
        speakText(item.text, (cfg && cfg.accent) || "en-GB");
      });
      popup.querySelector(".cn-translator-speak-translation-btn")?.addEventListener("click", async () => {
        const cfg = await chrome.runtime.sendMessage({ type: "CN_GET_CONFIG" });
        speakText(item.translation, (cfg && cfg.accent) || "en-GB");
      });
    }
    popup.querySelector(".cn-translator-close")?.addEventListener("click", removeSelectionPopup);
  }

  async function translateSelectionText(text) {
    const trimmed = (text || "").trim();
    if (!trimmed) return;

    const popup = showSelectionPopup(trimmed, "loading");
    const resp = await apiTranslate(trimmed, 'selection');
    if (!resp || !resp.ok) {
      renderSelectionResult(popup, null, (resp && resp.error) || "未知错误，请检查本地翻译服务是否启动、以及“选项”里的接口地址是否正确。");
      return;
    }
    renderSelectionResult(
      popup,
      { text: trimmed, translation: resp.translation, phonetic: resp.phonetic, target: resp.target },
      null
    );
  }

  // 点击页面其他地方时关闭选词弹层
  document.addEventListener("mousedown", (e) => {
    if (selectionPopup && !selectionPopup.contains(e.target)) {
      removeSelectionPopup();
    }
  });

  // ---------- 提取整页纯文字 ----------
  function isVisible(el) {
    if (!(el instanceof Element)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    return true;
  }

  // 收集“叶子块级元素”（不再包含其他块级/跳过标签的 p / li / h1-h6 等），
  // 目的只是为了拿到一份干净的、按阅读顺序排列的纯文字段落列表
  function collectLeafBlocks(root) {
    const result = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
      acceptNode(node) {
        if (SKIP_TAGS.has(node.tagName)) return NodeFilter.FILTER_REJECT;
        if (node.classList && node.classList.contains("cn-translator-sidebar")) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    let node = walker.currentNode;
    while (node) {
      if (BLOCK_TAGS.has(node.tagName) && isVisible(node)) {
        const hasBlockChild = Array.from(node.children).some(
          (c) => BLOCK_TAGS.has(c.tagName) || SKIP_TAGS.has(c.tagName)
        );
        const text = (node.textContent || "").trim();
        if (!hasBlockChild && text.length > 1 && !/^[\d\s\W]+$/.test(text)) {
          result.push(text);
        }
      }
      node = walker.nextNode();
    }
    return result;
  }

  // 提取纯文字：不带任何 HTML 标签，段落之间用换行符分隔，最终合并成一个字符串
  function extractPageText() {
    const paragraphs = collectLeafBlocks(document.body);
    // 去掉连续重复的段落（有些网站同一段文字会在骨架屏/隐藏节点里重复出现）
    const deduped = paragraphs.filter((p, i) => p !== paragraphs[i - 1]);
    return deduped.join("\n");
  }

  // ---------- 右侧翻译面板 ----------
  let sidebarEl = null;
  let cachedTranslation = null;

  function ensureSidebar() {
    if (sidebarEl) return sidebarEl;
    const panel = document.createElement("div");
    panel.className = "cn-translator-sidebar";
    panel.innerHTML = `
      <div class="cn-translator-sidebar-header">
        <span>整页翻译</span>
        <button class="cn-translator-sidebar-close" title="关闭">×</button>
      </div>
      <div class="cn-translator-sidebar-body"></div>
    `;
    document.body.appendChild(panel);
    panel.querySelector(".cn-translator-sidebar-close").addEventListener("click", closeSidebar);
    sidebarEl = panel;
    return panel;
  }

  function openSidebar() {
    const panel = ensureSidebar();
    requestAnimationFrame(() => panel.classList.add("cn-translator-sidebar-open"));
  }

  function closeSidebar() {
    if (!sidebarEl) return;
    sidebarEl.classList.remove("cn-translator-sidebar-open");
    const el = sidebarEl;
    sidebarEl = null;
    setTimeout(() => el.remove(), 250);
  }

  function setSidebarBody(html) {
    const panel = ensureSidebar();
    panel.querySelector(".cn-translator-sidebar-body").innerHTML = html;
  }

  function renderTranslationText(text) {
    return `<div class="cn-translator-sidebar-text">${escapeHtml(text).replace(/\n/g, "<br>")}</div>`;
  }

  async function translateWholePage() {
    openSidebar();
    setSidebarBody(`<div class="cn-translator-sidebar-loading">正在提取正文并翻译…</div>`);

    const text = extractPageText();
    if (!text) {
      setSidebarBody(`<div class="cn-translator-sidebar-error">未能在这个页面提取到正文文字。</div>`);
      return;
    }

    // 整页只发一次请求：text 是用换行符拼接好的整段纯文字，不再拆分成数组
    const resp = await apiTranslate(text, "page", false);

    if (!resp || !resp.ok) {
      setSidebarBody(
        `<div class="cn-translator-sidebar-error">翻译失败：${escapeHtml((resp && resp.error) || "未知错误")}</div>`
      );
      return;
    }

    const translation = resp.translation || "";
    cachedTranslation = translation;
    setSidebarBody(renderTranslationText(translation));
  }

  function toggleSidebar() {
    if (sidebarEl) {
      closeSidebar();
    } else if (cachedTranslation) {
      openSidebar();
      setSidebarBody(renderTranslationText(cachedTranslation));
    } else {
      translateWholePage();
    }
  }

  // ---------- 接收来自 background / popup 的消息 ----------
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === "CN_TRANSLATE_SELECTION") {
      const text = msg.text || window.getSelection().toString();
      translateSelectionText(text);
    } else if (msg.type === "CN_TRANSLATE_PAGE") {
      translateWholePage();
    } else if (msg.type === "CN_TOGGLE_SIDEBAR") {
      toggleSidebar();
    }
  });
})();
