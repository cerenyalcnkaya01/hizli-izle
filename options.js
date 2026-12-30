const FIELDS = Object.keys(self.HI_DEFAULTS);
const $ = (id) => document.getElementById(id);
const P = self.HI_PRESETS;

function sttHelp() {
  $("sttKeyHelp").innerHTML =
    $("sttProvider").value === "gemini"
      ? "Özet de Gemini ise boş bırakabilirsiniz, aynı anahtar kullanılır."
      : 'Groq anahtarı: <a href="https://console.groq.com/keys" target="_blank">console.groq.com/keys</a> (ücretsiz katmanı var). Yerel sunucuda boş bırakılabilir.';
}

async function load() {
  const { cfg } = await chrome.storage.local.get("cfg");
  const c = { ...self.HI_DEFAULTS, ...(cfg || {}) };
  for (const k of FIELDS) {
    const e = $(k);
    if (!e) continue;
    if (e.type === "checkbox") e.checked = !!c[k];
    else e.value = c[k];
  }
  sttHelp();
}

$("sttProvider").addEventListener("change", () => {
  const p = P.stt[$("sttProvider").value];
  $("sttBase").value = p.sttBase;
  $("sttModel").value = p.sttModel;
  sttHelp();
});

$("llmProvider").addEventListener("change", () => {
  const p = P.llm[$("llmProvider").value];
  $("llmBase").value = p.llmBase;
  $("llmModel").value = p.llmModel;
  $("llmModel").placeholder = $("llmProvider").value === "openai" ? "ör. gpt-4o-mini, llama3.1…" : "";
});

$("save").addEventListener("click", async () => {
  const cfg = {};
  for (const k of FIELDS) {
    const e = $(k);
    if (!e) continue;
    cfg[k] = e.type === "checkbox" ? e.checked : k === "listenRate" ? +e.value : e.value.trim();
  }
  await chrome.storage.local.set({ cfg });
  $("saved").textContent = "Kaydedildi ✓";
  setTimeout(() => ($("saved").textContent = ""), 2000);
});

load();
