const $ = (id) => document.getElementById(id);
let duration = 0;

const fmt = (s) => {
  s = Math.floor(s);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const p = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${p(m)}:${p(sec)}` : `${m}:${p(sec)}`;
};

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

// Mesaj gönder; içerik betiği yoksa (eklenti kurulmadan önce açılmış sekme) enjekte edip tekrar dene
async function send(msg) {
  const tab = await activeTab();
  try {
    return await chrome.tabs.sendMessage(tab.id, msg);
  } catch {
    try {
      await chrome.scripting.insertCSS({ target: { tabId: tab.id, allFrames: true }, files: ["overlay.css"] });
      await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ["content.js"] });
      return await chrome.tabs.sendMessage(tab.id, msg);
    } catch {
      return null;
    }
  }
}

function markRate(rate) {
  document.querySelectorAll("[data-rate]").forEach((b) =>
    b.classList.toggle("on", Math.abs(+b.dataset.rate - rate) < 0.01));
}

function updateInfo() {
  if (!duration) { $("info").textContent = ""; return; }
  const n = +$("frames").value;
  const est = Math.ceil((n * 0.4) / 60);
  $("info").textContent = `Her ${Math.round(duration / n)} sn'den bir kare · hazırlık ~${est} dk`;
}

// Otomatik mod anahtarları video olmasa da çalışır (ör. oynatıcı başka çerçevede)
chrome.storage.local.get(["autoMode", "autoAI"]).then((s) => {
  $("auto").checked = !!s.autoMode;
  $("autoAI").checked = s.autoAI !== false;
});
$("auto").addEventListener("change", () => chrome.storage.local.set({ autoMode: $("auto").checked }));
$("autoAI").addEventListener("change", () => chrome.storage.local.set({ autoAI: $("autoAI").checked }));

async function init() {
  const saved = await chrome.storage.local.get(["seconds", "frames"]);
  if (saved.seconds) $("seconds").value = saved.seconds;
  if (saved.frames) $("frames").value = saved.frames;

  const res = await send({ type: "status" });
  if (!res) {
    $("status").textContent = "Bu sekmede oynatılabilir video bulunamadı.";
    document.querySelectorAll("button").forEach((b) => (b.disabled = true));
    return;
  }
  duration = res.duration;
  $("status").textContent = `Video süresi: ${fmt(duration)} · 16x'te ${fmt(duration / 16)}`;
  markRate(res.rate);
  updateInfo();
}

document.querySelectorAll("[data-rate]").forEach((b) =>
  b.addEventListener("click", async () => {
    const res = await send({ type: "rate", rate: +b.dataset.rate });
    if (res) markRate(res.rate);
  }));

$("frames").addEventListener("change", updateInfo);

$("go").addEventListener("click", async () => {
  const seconds = +$("seconds").value, frames = +$("frames").value;
  await chrome.storage.local.set({ seconds, frames });
  const res = await send({ type: "summary", seconds, frames });
  if (res) window.close();
});

$("text").addEventListener("click", async () => {
  const res = await send({ type: "textSummary" });
  if (res) window.close();
});

$("opts").addEventListener("click", (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});

init();
