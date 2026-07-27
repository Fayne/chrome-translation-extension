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
