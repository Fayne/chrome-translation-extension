const DEFAULTS = {
  apiUrl: "https://laravel13.test/api/translate",
  timeoutMs: 60000
  accent: "en-GB"
};

function load() {
  chrome.storage.sync.get(DEFAULTS, (cfg) => {
    document.getElementById("apiUrl").value = cfg.apiUrl;
    document.getElementById("timeoutMs").value = cfg.timeoutMs;
    const radio = document.querySelector(`input[name="accent"][value="${cfg.accent}"]`);
    if (radio) radio.checked = true;
  });
}

document.getElementById("save").addEventListener("click", () => {
  const accentInput = document.querySelector('input[name="accent"]:checked');
  const cfg = {
    apiUrl: document.getElementById("apiUrl").value.trim() || DEFAULTS.apiUrl,
    timeoutMs: parseInt(document.getElementById("timeoutMs").value, 10) || DEFAULTS.timeoutMs,
    accent: (accentInput && accentInput.value) || DEFAULTS.accent
  };
  chrome.storage.sync.set(cfg, () => {
    const status = document.getElementById("status");
    status.textContent = "已保存 ✓";
    setTimeout(() => (status.textContent = ""), 1500);
  });
});

load();
