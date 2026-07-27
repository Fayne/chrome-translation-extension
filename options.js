const DEFAULTS = {
  apiUrl: "https://laravel13.test/api/translate",
  timeoutMs: 60000,
  accent: "en-GB",
  ollamaUrl: "http://127.0.0.1:11434",
  model: "qwen2.5:latest",
  direction: "auto"
};

function setModelStatus(text, isError) {
  const el = document.getElementById("modelStatus");
  el.textContent = text;
  el.style.color = isError ? "#dc2626" : "#6b7280";
}

// 用当前已保存的 model 值先渲染一个选项，避免下拉框在刷新前是空的
function renderModelOptions(models, selected) {
  const select = document.getElementById("model");
  select.innerHTML = "";

  const list = [...models];
  if (selected && !list.includes(selected)) list.unshift(selected);

  if (list.length === 0) {
    const opt = document.createElement("option");
    opt.value = "";
    opt.textContent = "（未获取到模型，请点击“刷新列表”）";
    select.appendChild(opt);
    return;
  }

  for (const name of list) {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name;
    if (name === selected) opt.selected = true;
    select.appendChild(opt);
  }
}

async function refreshModels(selected) {
  const ollamaUrl = document.getElementById("ollamaUrl").value.trim() || DEFAULTS.ollamaUrl;
  setModelStatus("正在从 Ollama 拉取模型列表…", false);
  const resp = await chrome.runtime.sendMessage({ type: "CN_LIST_OLLAMA_MODELS", ollamaUrl });
  if (!resp || !resp.ok) {
    setModelStatus(
      `获取失败：${(resp && resp.error) || "未知错误"}（请确认本机 Ollama 已启动，且地址正确）`,
      true
    );
    renderModelOptions([], selected);
    return;
  }
  renderModelOptions(resp.models, selected);
  setModelStatus(resp.models.length ? `已找到 ${resp.models.length} 个模型` : "未找到任何已安装的模型", false);
}

function load() {
  chrome.storage.sync.get(DEFAULTS, (cfg) => {
    document.getElementById("apiUrl").value = cfg.apiUrl;
    document.getElementById("timeoutMs").value = cfg.timeoutMs;
    document.getElementById("ollamaUrl").value = cfg.ollamaUrl;

    const accentRadio = document.querySelector(`input[name="accent"][value="${cfg.accent}"]`);
    if (accentRadio) accentRadio.checked = true;

    const directionRadio = document.querySelector(`input[name="direction"][value="${cfg.direction}"]`);
    if (directionRadio) directionRadio.checked = true;

    renderModelOptions(cfg.model ? [cfg.model] : [], cfg.model);
    refreshModels(cfg.model);
  });
}

document.getElementById("refreshModels").addEventListener("click", () => {
  const current = document.getElementById("model").value;
  refreshModels(current);
});

document.getElementById("save").addEventListener("click", () => {
  const accentInput = document.querySelector('input[name="accent"]:checked');
  const directionInput = document.querySelector('input[name="direction"]:checked');
  const cfg = {
    apiUrl: document.getElementById("apiUrl").value.trim() || DEFAULTS.apiUrl,
    timeoutMs: parseInt(document.getElementById("timeoutMs").value, 10) || DEFAULTS.timeoutMs,
    accent: (accentInput && accentInput.value) || DEFAULTS.accent,
    ollamaUrl: document.getElementById("ollamaUrl").value.trim() || DEFAULTS.ollamaUrl,
    model: document.getElementById("model").value || "",
    direction: (directionInput && directionInput.value) || DEFAULTS.direction
  };
  chrome.storage.sync.set(cfg, () => {
    const status = document.getElementById("status");
    status.textContent = "已保存 ✓";
    setTimeout(() => (status.textContent = ""), 1500);
  });
});

load();
