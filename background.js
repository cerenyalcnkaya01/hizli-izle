importScripts("defaults.js");

const RATES = [1, 1.5, 2, 3, 4, 8, 16];

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "hi-root", title: "Video hızı", contexts: ["all"] });
    for (const r of RATES) {
      chrome.contextMenus.create({ id: `rate-${r}`, parentId: "hi-root", title: `${r}x`, contexts: ["all"] });
    }
    chrome.contextMenus.create({ id: "hi-sep", parentId: "hi-root", type: "separator", contexts: ["all"] });
    chrome.contextMenus.create({ id: "summary", parentId: "hi-root", title: "Hızlı özet oluştur", contexts: ["all"] });
    chrome.contextMenus.create({ id: "text-summary", parentId: "hi-root", title: "Yazılı özet oluştur", contexts: ["all"] });
    chrome.contextMenus.create({ id: "hi-sep2", parentId: "hi-root", type: "separator", contexts: ["all"] });
    chrome.storage.local.get("autoMode").then((s) =>
      chrome.contextMenus.create({ id: "auto-mode", parentId: "hi-root", type: "checkbox", checked: !!s.autoMode, title: "Otomatik mod (devam, sorular, sonraki video)", contexts: ["all"] }));
  });
});

// Otomatik mod açılıp kapanınca sağ tık menüsündeki işareti ve simge rozetini güncelle
function syncAuto(on) {
  chrome.contextMenus.update("auto-mode", { checked: !!on }, () => void chrome.runtime.lastError);
  chrome.action.setBadgeText({ text: on ? "OTO" : "" });
  chrome.action.setBadgeBackgroundColor({ color: "#2e9d5b" });
}
chrome.storage.onChanged.addListener((c, area) => { if (area === "local" && c.autoMode) syncAuto(c.autoMode.newValue); });
chrome.runtime.onStartup.addListener(() => chrome.storage.local.get("autoMode").then((s) => syncAuto(s.autoMode)));

// Sekmeye mesaj gönder; içerik betiği yoksa enjekte edip tekrar dene
async function send(tabId, msg) {
  try {
    return await chrome.tabs.sendMessage(tabId, msg);
  } catch {
    try {
      await chrome.scripting.insertCSS({ target: { tabId, allFrames: true }, files: ["overlay.css"] });
      await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ["content.js"] });
      return await chrome.tabs.sendMessage(tabId, msg);
    } catch {
      return null;
    }
  }
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.id) return;
  const id = String(info.menuItemId);
  if (id.startsWith("rate-")) {
    await send(tab.id, { type: "rate", rate: parseFloat(id.slice(5)) });
  } else if (id === "summary") {
    const s = await chrome.storage.local.get(["seconds", "frames"]);
    await send(tab.id, { type: "summary", seconds: s.seconds || 10, frames: s.frames || 120 });
  } else if (id === "text-summary") {
    await send(tab.id, { type: "textSummary" });
  } else if (id === "auto-mode") {
    await chrome.storage.local.set({ autoMode: !!info.checked });
  }
});

// ---------- Yazılı özet: API çağrıları ----------

async function getCfg() {
  const { cfg } = await chrome.storage.local.get("cfg");
  const c = { ...self.HI_DEFAULTS, ...(cfg || {}) };
  // İkisi de Gemini ise tek anahtar yeter
  if (c.sttProvider === "gemini" && !c.sttKey && c.llmProvider === "gemini") c.sttKey = c.llmKey;
  return c;
}

// ---------- Gemini ----------
async function gemini(base, key, model, parts, temperature = 0.3) {
  const url = `${trimSlash(base)}/models/${encodeURIComponent(model)}:generateContent`;
  const res = await fetchRetry(url, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": key },
    body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: { temperature } })
  }, 6);
  if (!res.ok) {
    const err = await res.text();
    if (res.status === 429) throw new Error("Gemini ücretsiz kullanım sınırı doldu, biraz bekleyip tekrar deneyin. " + err.slice(0, 150));
    throw new Error(`Gemini hatası (${res.status}): ${err.slice(0, 200)}`);
  }
  const j = await res.json();
  const cand = j.candidates?.[0];
  const text = (cand?.content?.parts || []).map((p) => p.text || "").join("");
  if (!text && cand?.finishReason && cand.finishReason !== "STOP") throw new Error("Gemini yanıt vermedi: " + cand.finishReason);
  return text;
}

// Gemini'ye ses parçası gönder, "[dk:sn] metin" satırlarını segmentlere çevir
async function geminiTranscribe(cfg, b64, mime) {
  const lang = cfg.sttLang === "tr" ? "Türkçe" : cfg.sttLang === "en" ? "İngilizce" : "kendi dilinde";
  const prompt =
    `Bu ses kaydındaki konuşmayı ${lang} olarak, kelimesi kelimesine yazıya dök. ` +
    `Her 15-30 saniyede bir, cümle başında yeni satır aç ve satırı kaydın başından itibaren geçen süreyle [dk:sn] biçiminde başlat. ` +
    `Örnek: [0:00] ... [0:24] ... Sadece transkripti yaz, yorum ekleme. Konuşma yoksa hiçbir şey yazma.`;
  const text = await gemini(cfg.sttBase, cfg.sttKey, cfg.sttModel, [
    { text: prompt },
    { inline_data: { mime_type: mime, data: b64 } }
  ], 0);
  const segments = [];
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const m = line.match(/^\[?(\d{1,2}(?::\d{2}){1,2})\]?\s*(.*)$/);
    if (m) segments.push({ start: m[1].split(":").reduce((a, b) => a * 60 + +b, 0), text: m[2] });
    else if (segments.length) segments[segments.length - 1].text += " " + line;
    else segments.push({ start: 0, text: line });
  }
  return { text, segments };
}

const isLocal = (url) => /\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(url || "");
const trimSlash = (s) => (s || "").replace(/\/+$/, "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 429 / 5xx hatalarında birkaç kez tekrar dene
async function fetchRetry(url, opts, tries = 4) {
  for (let i = 0; ; i++) {
    const res = await fetch(url, opts);
    if (res.ok || i >= tries - 1 || !(res.status === 429 || res.status >= 500)) return res;
    const wait = Number(res.headers.get("retry-after")) * 1000 || 4000 * (i + 1);
    await sleep(Math.min(wait, 30000));
  }
}

async function transcribe(cfg, b64, mime) {
  if (cfg.sttProvider === "gemini") return geminiTranscribe(cfg, b64, mime);
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const blob = new Blob([bin], { type: (mime || "audio/webm").split(";")[0] });
  for (const format of ["verbose_json", "json"]) {
    const fd = new FormData();
    fd.append("file", blob, "audio.webm");
    fd.append("model", cfg.sttModel);
    fd.append("response_format", format);
    if (format === "verbose_json") fd.append("timestamp_granularities[]", "segment");
    if (cfg.sttLang && cfg.sttLang !== "auto") fd.append("language", cfg.sttLang);
    const res = await fetchRetry(trimSlash(cfg.sttBase) + "/audio/transcriptions", {
      method: "POST",
      headers: cfg.sttKey ? { Authorization: "Bearer " + cfg.sttKey } : {},
      body: fd
    });
    if (res.ok) {
      const j = await res.json();
      return {
        text: j.text || "",
        segments: (j.segments || []).map((s) => ({ start: s.start || 0, text: s.text || "" }))
      };
    }
    const err = await res.text();
    // Bazı modeller (ör. gpt-4o-transcribe) verbose_json desteklemiyor → düz json ile tekrar dene
    if (format === "json" || res.status !== 400) {
      throw new Error(`Ses yazıya dökülemedi (${res.status}): ${err.slice(0, 200)}`);
    }
  }
}

async function llm(cfg, prompt) {
  if (cfg.llmProvider === "gemini") return gemini(cfg.llmBase, cfg.llmKey, cfg.llmModel, [{ text: prompt }]);
  if (cfg.llmProvider === "anthropic") {
    const res = await fetchRetry(trimSlash(cfg.llmBase) + "/v1/messages", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-api-key": cfg.llmKey,
        "anthropic-version": "2023-06-01",
        "anthropic-dangerous-direct-browser-access": "true"
      },
      body: JSON.stringify({ model: cfg.llmModel, max_tokens: 8000, messages: [{ role: "user", content: prompt }] })
    });
    if (!res.ok) throw new Error(`Özet oluşturulamadı (${res.status}): ${(await res.text()).slice(0, 200)}`);
    const j = await res.json();
    return (j.content || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
  }
  const res = await fetchRetry(trimSlash(cfg.llmBase) + "/chat/completions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(cfg.llmKey ? { Authorization: "Bearer " + cfg.llmKey } : {})
    },
    body: JSON.stringify({ model: cfg.llmModel, messages: [{ role: "user", content: prompt }] })
  });
  if (!res.ok) throw new Error(`Özet oluşturulamadı (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const j = await res.json();
  return j.choices?.[0]?.message?.content || "";
}

const fmt = (s) => {
  s = Math.max(0, Math.floor(s || 0));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  const p = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${p(m)}:${p(sec)}` : `${m}:${p(sec)}`;
};

function finalPrompt(cfg, body, meta, isNotes) {
  return `Aşağıda "${meta.title}" başlıklı, ${fmt(meta.duration)} süren bir videonun ${
    isNotes ? "bölüm bölüm çıkarılmış notları" : "zaman damgalı transkripti"
  } var. Transkript otomatik oluşturuldu; yazım ve duyma hataları olabilir.

${cfg.outLang} dilinde, video izlenmemiş gibi okunabilecek yazılı bir özet hazırla. Markdown biçimi:

## Kısaca
Videonun ne anlattığını 2-4 cümleyle özetle.

## Bölümler
Her konu için "### [dk:sn] Konu başlığı" yaz, altına o bölümdeki önemli noktaları madde madde sırala.

## Önemli kavramlar ve bilgiler
Tanımlar, formüller, rakamlar, isimler, tarihler, örnekler (varsa).

## Sonuç
Videonun vardığı sonuç veya ana mesaj, 1-3 cümle.

Kurallar: Yalnızca metinde geçen bilgileri kullan, dışarıdan bilgi ekleme. Zaman damgalarını metindeki biçimle aynı yaz ([dk:sn] veya [sa:dk:sn]). Markdown dışında açıklama ekleme.

<metin>
${body}
</metin>`;
}

function partPrompt(cfg, body, i, n) {
  return `Aşağıda uzun bir videonun transkriptinin ${i}/${n}. parçası var. Bu parçadaki konuları sırayla, zaman damgalarıyla ([dk:sn]) ve tüm önemli ayrıntılarla (tanım, rakam, örnek) ${cfg.outLang} madde madde not al. Sadece notları yaz.

<metin>
${body}
</metin>`;
}

async function summarize(cfg, transcript, meta) {
  const LIMIT = 60000; // karakter; daha uzunsa parça parça özetle
  if (transcript.length <= LIMIT) return llm(cfg, finalPrompt(cfg, transcript, meta, false));
  const parts = [];
  let buf = "";
  for (const line of transcript.split("\n")) {
    if (buf.length + line.length > LIMIT && buf) { parts.push(buf); buf = ""; }
    buf += line + "\n";
  }
  if (buf) parts.push(buf);
  const notes = [];
  for (let i = 0; i < parts.length; i++) notes.push(await llm(cfg, partPrompt(cfg, parts[i], i + 1, parts.length)));
  return llm(cfg, finalPrompt(cfg, notes.join("\n\n"), meta, true));
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handlers = {
    // Sekmenin sesini içerik betiğinin kullanabileceği bir akış kimliği olarak ver
    async tabStreamId() {
      const tabId = sender.tab?.id;
      if (tabId == null) throw new Error("Sekme bulunamadı");
      const id = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId, consumerTabId: tabId });
      return { id };
    },
    async getConfig() {
      const c = await getCfg();
      return {
        listenRate: +c.listenRate || 2,
        useCaptions: !!c.useCaptions,
        sttLang: c.sttLang,
        sttProvider: c.sttProvider,
        hasStt: !!c.sttKey || isLocal(c.sttBase),
        hasLlm: !!c.llmKey || isLocal(c.llmBase)
      };
    },
    async transcribe() { return transcribe(await getCfg(), msg.b64, msg.mime); },
    async summarize() {
      return { text: await summarize(await getCfg(), msg.transcript, { title: msg.title, duration: msg.duration }) };
    },
    async openOptions() { await chrome.runtime.openOptionsPage(); return {}; },

    // ---------- Otomatik mod ----------
    // Oynatıcı iframe içindeyse videonun durumunu sekmedeki diğer çerçevelere ilet
    async autoVideoState() {
      if (sender.tab?.id != null) chrome.tabs.sendMessage(sender.tab.id, { type: "autoVideoStateRelay", state: msg.state }).catch(() => {});
      return {};
    },
    async autoLog() {
      if (sender.tab?.id != null) chrome.tabs.sendMessage(sender.tab.id, { type: "autoLogRelay", msg: msg.msg }, { frameId: 0 }).catch(() => {});
      return {};
    },
    async answerQuestion() {
      const cfg = await getCfg();
      if (!cfg.llmKey && !isLocal(cfg.llmBase)) throw new Error("Ayarlar'da özet (yapay zekâ) API anahtarı yok, seçenekler sırayla deneniyor.");
      const opts = msg.options.map((o, i) => `${i + 1}) ${o}`).join("\n");
      const prompt =
        `Bir eğitim sitesinde video izlenirken çıkan bir dikkat kontrolü sorusu var. Doğru seçeneği bul.\n` +
        `Sayfa: ${msg.page || ""}\n\nSoru:\n${msg.question}\n\nSeçenekler:\n${opts}\n\n` +
        `Yalnızca doğru seçeneğin numarasını yaz (ör. 2). Açıklama ekleme.`;
      const text = await llm(cfg, prompt);
      const n = parseInt((text.match(/\d+/) || [])[0], 10);
      return { index: Number.isFinite(n) ? n - 1 : -1 };
    }
  };
  const h = handlers[msg?.type];
  if (!h) return false;
  h().then(
    (r) => sendResponse({ ok: true, ...r }),
    (e) => sendResponse({ ok: false, error: e?.message || String(e) })
  );
  return true; // yanıt asenkron
});
