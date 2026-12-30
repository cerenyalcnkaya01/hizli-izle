// Yazılı özet için varsayılan ayarlar (background.js ve options.js ortak kullanır)
self.HI_PRESETS = {
  stt: {
    gemini: { sttBase: "https://generativelanguage.googleapis.com/v1beta", sttModel: "gemini-3.8-flash" },
    openai: { sttBase: "https://api.groq.com/openai/v1", sttModel: "whisper-large-v3-turbo" }
  },
  llm: {
    gemini: { llmBase: "https://generativelanguage.googleapis.com/v1beta", llmModel: "gemini-3.8-flash" },
    anthropic: { llmBase: "https://api.anthropic.com", llmModel: "claude-sonnet-5-5" },
    openai: { llmBase: "https://api.openai.com/v1", llmModel: "" }
  }
};

self.HI_DEFAULTS = {
  // Ses → yazı: "gemini" (Google) veya "openai" (OpenAI uyumlu Whisper: Groq, OpenAI, yerel sunucu)
  sttProvider: "gemini",
  ...self.HI_PRESETS.stt.gemini,
  sttKey: "", // Gemini'de boş bırakılırsa özet anahtarı kullanılır
  sttLang: "tr", // "auto" = otomatik algıla

  // Özet: "gemini", "anthropic" veya "openai" (OpenAI uyumlu /chat/completions)
  llmProvider: "gemini",
  ...self.HI_PRESETS.llm.gemini,
  llmKey: "",
  outLang: "Türkçe",

  listenRate: 2,      // ses dinlenirken oynatma hızı
  useCaptions: true   // YouTube'da altyazı varsa önce onu kullan
};
