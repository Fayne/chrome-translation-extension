const DEFAULTS = {
  apiUrl: "https://laravel13.test/api/translate",
  timeoutMs: 60000
};

function load() {
  chrome.storage.sync.get(DEFAULTS, (cfg) => {
    document.getElementById("apiUrl").value = cfg.apiUrl;
    document.getElementById("timeoutMs").value = cfg.timeoutMs;
  });
}

document.getElementById("save").addEventListener("click", () => {
  const cfg = {
    apiUrl: document.getElementById("apiUrl").value.trim() || DEFAULTS.apiUrl,
    timeoutMs: parseInt(document.getElementById("timeoutMs").value, 10) || DEFAULTS.timeoutMs
  };
  chrome.storage.sync.set(cfg, () => {
    const status = document.getElementById("status");
    status.textContent = "已保存 ✓";
    setTimeout(() => (status.textContent = ""), 1500);
  });
});

load();
