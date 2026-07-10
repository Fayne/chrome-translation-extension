const DEFAULTS = {
  apiUrl: "https://laravel13.test/api/translate",
  batchSize: 20,
  concurrency: 1,
  timeoutMs: 30000
};

function load() {
  chrome.storage.sync.get(DEFAULTS, (cfg) => {
    document.getElementById("apiUrl").value = cfg.apiUrl;
    document.getElementById("batchSize").value = cfg.batchSize;
    document.getElementById("concurrency").value = cfg.concurrency;
    document.getElementById("timeoutMs").value = cfg.timeoutMs;
  });
}

document.getElementById("save").addEventListener("click", () => {
  const cfg = {
    apiUrl: document.getElementById("apiUrl").value.trim() || DEFAULTS.apiUrl,
    batchSize: parseInt(document.getElementById("batchSize").value, 10) || DEFAULTS.batchSize,
    concurrency: parseInt(document.getElementById("concurrency").value, 10) || DEFAULTS.concurrency,
    timeoutMs: parseInt(document.getElementById("timeoutMs").value, 10) || DEFAULTS.timeoutMs
  };
  chrome.storage.sync.set(cfg, () => {
    const status = document.getElementById("status");
    status.textContent = "已保存 ✓";
    setTimeout(() => (status.textContent = ""), 1500);
  });
});

load();
