// content.js —— 注入到每个页面
// 功能：
//  1. 整页翻译（把可见的“叶子块级元素”文本收集起来分批发给后台翻译，插入中文译文）
//  2. 选中文字后右键翻译，弹出小卡片显示：原文 / 译文 / 音标
//  3. 一键切换显示/隐藏原文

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
  const TRANSLATED_ATTR = "data-cn-translated";
  const TRANSLATION_CLASS = "cn-translator-inserted";

  let pageTranslated = false;
  let originalHidden = false;

  // ---------- 与 background 通信 ----------
  function apiTranslate(items, reqType, needPhonetic) {
    return chrome.runtime.sendMessage({
      type: "CN_API_TRANSLATE",
      items,
      reqType,
      needPhonetic
    });
  }

  // ---------- 选词翻译弹层 ----------
  let selectionPopup = null;

  function removeSelectionPopup() {
    if (selectionPopup) {
      selectionPopup.remove();
      selectionPopup = null;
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
      const phoneticHtml = item.phonetic
        ? `<div class="cn-translator-phonetic">/${escapeHtml(item.phonetic)}/</div>`
        : "";
      popup.innerHTML = `
        <div class="cn-translator-popup-header">
          <span class="cn-translator-original">${escapeHtml(item.text || "")}</span>
          <button class="cn-translator-close">×</button>
        </div>
        ${phoneticHtml}
        <div class="cn-translator-body cn-translator-translation">${escapeHtml(item.translation || "")}</div>
      `;
    }
    popup.querySelector(".cn-translator-close")?.addEventListener("click", removeSelectionPopup);
  }

  async function translateSelectionText(text) {
    const trimmed = (text || "").trim();
    if (!trimmed) return;

    const popup = showSelectionPopup(trimmed, "loading");
    const needPhonetic = isLikelyWordOrShortPhrase(trimmed);

    const resp = await apiTranslate([{ text: trimmed }], "selection", needPhonetic);
    if (!resp || !resp.ok) {
      renderSelectionResult(popup, null, (resp && resp.error) || "未知错误，请检查本地翻译服务是否启动、以及“选项”里的接口地址是否正确。");
      return;
    }
    renderSelectionResult(popup, resp.results[0] || { text: trimmed, translation: "" }, null);
  }

  // 点击页面其他地方时关闭弹层
  document.addEventListener("mousedown", (e) => {
    if (selectionPopup && !selectionPopup.contains(e.target)) {
      removeSelectionPopup();
    }
  });

  function escapeHtml(str) {
    const div = document.createElement("div");
    div.textContent = str;
    return div.innerHTML;
  }

  // ---------- 整页翻译 ----------
  function isVisible(el) {
    if (!(el instanceof Element)) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    return true;
  }

  function collectLeafBlocks(root) {
    const result = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
      acceptNode(node) {
        if (SKIP_TAGS.has(node.tagName)) return NodeFilter.FILTER_REJECT;
        if (node.hasAttribute && node.hasAttribute(TRANSLATED_ATTR)) return NodeFilter.FILTER_REJECT;
        if (node.classList && node.classList.contains(TRANSLATION_CLASS)) return NodeFilter.FILTER_REJECT;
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
          result.push(node);
        }
      }
      node = walker.nextNode();
    }
    return result;
  }

  function chunkBlocks(blocks, batchSize) {
    const chunks = [];
    let current = [];
    let currentLen = 0;
    for (const el of blocks) {
      const text = el.textContent.trim();
      current.push(el);
      currentLen += text.length;
      if (current.length >= batchSize || currentLen > 2000) {
        chunks.push(current);
        current = [];
        currentLen = 0;
      }
    }
    if (current.length) chunks.push(current);
    return chunks;
  }

  function insertTranslation(el, translation) {
    if (!translation) return;
    el.setAttribute(TRANSLATED_ATTR, "1");
    const div = document.createElement("div");
    div.className = TRANSLATION_CLASS;
    div.textContent = translation;
    el.insertAdjacentElement("afterend", div);
  }

  async function runPool(tasks, concurrency) {
    let idx = 0;
    const workers = new Array(Math.max(1, concurrency)).fill(null).map(async () => {
      while (idx < tasks.length) {
        const current = idx++;
        await tasks[current]();
      }
    });
    await Promise.all(workers);
  }

  let pageStatusBadge = null;
  function showStatusBadge(text) {
    if (!pageStatusBadge) {
      pageStatusBadge = document.createElement("div");
      pageStatusBadge.className = "cn-translator-status-badge";
      document.body.appendChild(pageStatusBadge);
    }
    pageStatusBadge.textContent = text;
    pageStatusBadge.style.display = "block";
  }
  function hideStatusBadge() {
    if (pageStatusBadge) pageStatusBadge.style.display = "none";
  }

  async function translateWholePage() {
    if (pageTranslated) return;
    pageTranslated = true;

    const cfg = await chrome.runtime.sendMessage({ type: "CN_GET_CONFIG" });
    const batchSize = (cfg && cfg.batchSize) || 20;
    const concurrency = (cfg && cfg.concurrency) || 1;

    const blocks = collectLeafBlocks(document.body);
    if (blocks.length === 0) {
      hideStatusBadge();
      return;
    }
    const chunks = chunkBlocks(blocks, batchSize);

    let done = 0;
    showStatusBadge(`翻译中… 0/${chunks.length} 批`);

    const tasks = chunks.map((chunkEls) => async () => {
      const items = chunkEls.map((el) => ({ text: el.textContent.trim() }));
      const resp = await apiTranslate(items, "page", false);
      done += 1;
      showStatusBadge(`翻译中… ${done}/${chunks.length} 批`);
      if (resp && resp.ok) {
        resp.results.forEach((r, i) => {
          insertTranslation(chunkEls[i], r.translation);
        });
      } else {
        console.warn("[网页译中] 批量翻译失败：", resp && resp.error);
      }
    });

    await runPool(tasks, concurrency);
    showStatusBadge("翻译完成 ✓");
    setTimeout(hideStatusBadge, 2000);
  }

  function toggleOriginalVisibility() {
    originalHidden = !originalHidden;
    document.querySelectorAll(`[${TRANSLATED_ATTR}]`).forEach((el) => {
      el.style.display = originalHidden ? "none" : "";
    });
  }

  // ---------- 接收来自 background / popup 的消息 ----------
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === "CN_TRANSLATE_SELECTION") {
      const text = msg.text || window.getSelection().toString();
      translateSelectionText(text);
    } else if (msg.type === "CN_TRANSLATE_PAGE") {
      translateWholePage();
    } else if (msg.type === "CN_TOGGLE_ORIGINAL") {
      toggleOriginalVisibility();
    } else if (msg.type === "CN_GET_PAGE_STATE") {
      sendResponse({ pageTranslated, originalHidden });
    }
  });
})();
