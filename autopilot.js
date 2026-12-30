// Hızlı İzle – Otomatik mod
// Açıkken: "Devam / Hâlâ izliyorum" pencerelerini kapatır, dikkat sorularını cevaplar,
// "izledim" onaylarını işaretler ve video gerçekten bittiğinde sonraki videoya geçer.
(() => {
  if (window.__hiAutoLoaded) return;
  window.__hiAutoLoaded = true;

  const TOP = window === window.top;
  const TICK_MS = 1500;
  const MIN_COVERAGE = 0.9;   // videonun en az %90'ı gerçekten oynatılmış olmalı
  const END_STABLE_MS = 3000; // bitti durumu bu kadar süre değişmeden kalmalı
  const tr = (s) => (s || "").toLocaleLowerCase("tr");

  let on = false;
  let useAI = true;
  let lastRate = null;
  let timer = null;

  // ---------- metin eşleştirme ----------
  const norm = (s) => tr(s).replace(/[^\p{L}\p{N}' ]+/gu, " ").replace(/\s+/g, " ").trim();
  const YES = /^(evet|evet izliyorum|izliyorum|buradayım|hala buradayım|hâlâ buradayım|hala izliyorum|hâlâ izliyorum|yes|yes i'?m here|i'?m (still )?here|still watching|i'?m still watching)$/;
  const CONTINUE = /^(devam|devam et|devam edin|devam etmek için tıklayın|izlemeye devam et|videoya devam et|tamam|ok|okay|anladım|onayla|onaylıyorum|evet|evet izliyorum|izliyorum|buradayım|hala buradayım|hâlâ buradayım|continue|continue watching|resume|got it|i'?m (still )?here|still watching|yes)$/;
  const NEXT = /^(sonraki|sonraki video|sonraki ders|sonraki konu|sonraki bölüm|sonraki içerik|sonraki adım|bir sonraki|bir sonraki video|bir sonraki ders|ileri|sonraki ünite|devam|devam et|tamamla|tamamla ve devam et|tamamlandı olarak işaretle|next|next video|next lesson|next lecture|next item|complete and continue|mark as complete|mark complete|continue)$/;
  const SUBMIT = /^(gönder|cevapla|yanıtla|cevabı gönder|kontrol et|onayla|tamam|devam|devam et|kaydet|submit|check|answer|ok|continue|next|sonraki)$/;
  const CONFIRM_BOX = /(izledim|izlediğimi|onaylıyorum|okudum|tamamladım|watched|i confirm|i have watched)/;
  const EXCLUDE = /(çıkış|oturumu kapat|iptal|sil|vazgeç|geri|önceki|previous|back|cancel|delete|log ?out|sign ?out|sınavı bitir|sınavı gönder|sınavı tamamla|satın al|öde|abone|paylaş|share|indir|download)/;

  // ---------- görünürlük / konum ----------
  function visible(el) {
    if (!el || !el.isConnected) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    if (s.visibility === "hidden" || s.display === "none" || +s.opacity < 0.05) return false;
    return r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
  }
  const disabled = (el) => el.disabled || el.getAttribute("aria-disabled") === "true" || /\bdisabled\b/.test(el.className || "");
  const ours = (el) => !!el.closest(".hi-overlay, .hi-panel, .hi-auto-badge");
  const label = (el) => (el.innerText || el.value || el.getAttribute("aria-label") || el.title || "").trim();

  const MODAL_SEL = 'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"], .modal, .popup, .swal2-popup, [class*="modal"], [class*="popup"], [class*="dialog"], [class*="overlay"], [class*="lightbox"]';
  function inModal(el) {
    if (el.closest(MODAL_SEL)) return true;
    for (let p = el; p && p !== document.body; p = p.parentElement) {
      if (getComputedStyle(p).position === "fixed") return true;
    }
    return false;
  }
  function overVideo(el, v) {
    if (!v) return false;
    const a = el.getBoundingClientRect(), b = v.getBoundingClientRect();
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  }

  function clickables(root = document) {
    return [...root.querySelectorAll('button, a, [role="button"], input[type="button"], input[type="submit"], .btn, [class*="button"]')]
      .filter((el) => !ours(el) && !disabled(el) && visible(el) && label(el).length <= 60);
  }

  function realClick(el) {
    el.scrollIntoView?.({ block: "nearest" });
    const r = el.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, view: window, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    for (const t of ["pointerdown", "mousedown", "pointerup", "mouseup"]) {
      el.dispatchEvent(new (t.startsWith("pointer") ? PointerEvent : MouseEvent)(t, o));
    }
    el.click();
  }

  // ---------- video durumu ----------
  function findVideo() {
    const vids = [...document.querySelectorAll("video")].filter((v) => v.duration > 0 && isFinite(v.duration));
    if (!vids.length) return null;
    const area = (v) => { const r = v.getBoundingClientRect(); return r.width * r.height; };
    return vids.sort((a, b) => area(b) - area(a))[0];
  }
  function coverage(v) {
    let t = 0;
    for (let i = 0; i < v.played.length; i++) t += v.played.end(i) - v.played.start(i);
    return Math.min(1, t / v.duration);
  }
  const atEnd = (v) => v.ended || v.duration - v.currentTime < 1.5;
  const srcKey = (v) => (v.currentSrc || v.src || "") + "|" + Math.round(v.duration);

  // Videonun gerçekten bittiğinden emin olmak için: sonda olmalı, büyük kısmı oynatılmış
  // olmalı ve bu durum birkaç saniye boyunca değişmemeli.
  const vs = { key: null, doneSince: 0, nextTries: 0, lastNextAt: 0, autoPlayed: false, sitePaused: false, rateUntil: 0 };
  let remote = null; // başka bir çerçevedeki videonun durumu (oynatıcı iframe içindeyse)

  function videoPhase(v) {
    if (!v) {
      if (remote && Date.now() - remote.at < 6000) {
        // Oynatıcı başka çerçevede: yeni video başlayınca sayaçları sıfırla
        if (remote.key !== vs.key) Object.assign(vs, { key: remote.key, nextTries: 0, lastNextAt: 0 });
        return remote;
      }
      return { has: false };
    }
    const key = srcKey(v);
    if (key !== vs.key) {
      Object.assign(vs, { key, doneSince: 0, nextTries: 0, lastNextAt: 0, autoPlayed: false, sitePaused: false, rateUntil: Date.now() + 6000 });
      bindVideo(v);
      if (lastRate && lastRate !== 1) v.playbackRate = lastRate;
    }
    const cov = coverage(v);
    const done = atEnd(v) && cov >= MIN_COVERAGE;
    if (done) vs.doneSince ||= Date.now(); else vs.doneSince = 0;
    const ended = done && Date.now() - vs.doneSince >= END_STABLE_MS;
    const state = { has: true, ended, playing: !v.paused && !v.ended, cov, atEnd: atEnd(v), key, at: Date.now() };
    chrome.runtime.sendMessage({ type: "autoVideoState", state }).catch(() => {});
    return state;
  }

  // Kullanıcı kendisi durdurduysa dokunma; site durdurduysa (sekme değişti, pencere açıldı) devam ettir
  let lastUserInput = 0;
  for (const t of ["pointerdown", "keydown"]) {
    addEventListener(t, (e) => { if (e.isTrusted) lastUserInput = Date.now(); }, true);
  }
  function bindVideo(v) {
    if (v.__hiAutoBound) return;
    v.__hiAutoBound = true;
    v.addEventListener("pause", () => {
      if (!on || v.ended) return;
      vs.sitePaused = Date.now() - lastUserInput > 800;
    });
    v.addEventListener("play", () => { vs.sitePaused = false; });
    v.addEventListener("ratechange", () => {
      // Yeni videoda site hızı 1x'e çekerse seçilen hızı geri uygula
      if (on && lastRate && Date.now() < vs.rateUntil && Math.abs(v.playbackRate - lastRate) > 0.01) v.playbackRate = lastRate;
    });
  }

  async function tryPlay(v) {
    try { await v.play(); return true; } catch {}
    try { v.muted = true; await v.play(); log("Tarayıcı sesli otomatik oynatmaya izin vermedi, video sessiz başlatıldı"); return true; } catch {}
    return false;
  }

  // ---------- sorular ----------
  const attempts = new Map(); // soru anahtarı → { tried:Set, at }
  const qKey = (q) => norm(q.text).slice(0, 200) + "#" + q.options.map((o) => norm(o.label)).join("|");

  function optionLabel(input) {
    const l = input.labels?.[0] || input.closest("label");
    return ((l && l.innerText) || input.getAttribute("aria-label") || input.parentElement?.innerText || input.value || "").trim();
  }
  function questionText(container, optLabels) {
    let el = container;
    for (let i = 0; i < 4 && el; i++, el = el.parentElement) {
      let t = el.innerText || "";
      for (const o of optLabels) t = t.replace(o, " ");
      t = t.replace(/\s+/g, " ").trim();
      if (t.length >= 8) return { text: t.slice(0, 1200), root: el };
    }
    return { text: "", root: container };
  }
  function commonAncestor(els) {
    let a = els[0];
    while (a && !els.every((e) => a.contains(e))) a = a.parentElement;
    return a || document.body;
  }

  function findQuestions() {
    const out = [];
    // 1) Radyo düğmeli sorular (seçenekler gizli input + özel tasarımlı label olabilir)
    const groups = new Map();
    for (const r of document.querySelectorAll('input[type="radio"]')) {
      if (ours(r)) continue;
      const lab = r.labels?.[0] || r.closest("label");
      if (!visible(r) && !(lab && visible(lab))) continue;
      const g = r.name || r.closest("form, fieldset") || r.parentElement?.parentElement || r;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(r);
    }
    for (const radios of groups.values()) {
      if (radios.length < 2) continue;
      const options = radios.map((r) => ({ label: optionLabel(r), el: r, kind: "radio" }));
      const container = commonAncestor(radios);
      const { text, root } = questionText(container, options.map((o) => o.label));
      out.push({ text, options, root, kind: "radio" });
    }
    // 2) Açılır pencerede soru + seçenek düğmeleri ("Videoyu izliyor musunuz?  [Evet] [Hayır]")
    for (const m of document.querySelectorAll(MODAL_SEL)) {
      if (ours(m) || !visible(m) || m.querySelector('input[type="radio"]')) continue;
      if (out.some((q) => m.contains(q.root) || q.root.contains(m))) continue;
      const btns = clickables(m).filter((b) => !EXCLUDE.test(norm(label(b))));
      const optBtns = btns.filter((b) => !SUBMIT.test(norm(label(b))) || YES.test(norm(label(b))));
      const txt = (m.innerText || "").replace(/\s+/g, " ").trim();
      if (optBtns.length < 2 || !/\?/.test(txt)) continue;
      const options = optBtns.map((b) => ({ label: label(b), el: b, kind: "button" }));
      let q = txt;
      for (const o of options) q = q.replace(o.label, " ");
      out.push({ text: q.replace(/\s+/g, " ").trim().slice(0, 1200), options, root: m, kind: "button" });
    }
    return out;
  }

  async function chooseIndex(q, tried) {
    const free = q.options.map((_, i) => i).filter((i) => !tried.has(i));
    if (!free.length) return -1;
    // "İzliyor musunuz?" türü sorularda AI'a gerek yok
    const yes = free.find((i) => YES.test(norm(q.options[i].label)));
    if (yes != null) return yes;
    if (useAI && tried.size === 0) {
      const r = await chrome.runtime.sendMessage({
        type: "answerQuestion",
        question: q.text,
        options: q.options.map((o) => o.label),
        page: (window.top === window ? document.title : "") || document.title,
        url: location.href
      }).catch(() => null);
      if (r?.ok && r.index >= 0 && r.index < q.options.length) return r.index;
      if (r && !r.ok) log("Yapay zekâ cevaplayamadı: " + (r.error || "").slice(0, 120));
    }
    return free[0]; // yanlış çıkarsa bir sonraki turda diğer seçenek denenir
  }

  function findSubmit(root) {
    for (let el = root, i = 0; el && i < 4; el = el.parentElement, i++) {
      const b = clickables(el).find((x) => { const t = norm(label(x)); return SUBMIT.test(t) && !EXCLUDE.test(t); });
      if (b) return b;
    }
    return null;
  }

  async function answerQuestions() {
    let acted = false;
    for (const q of findQuestions()) {
      const key = qKey(q);
      const a = attempts.get(key) || { tried: new Set(), at: 0 };
      if (Date.now() - a.at < 4000) continue; // önceki cevabın sonucunu bekle
      // Radyo sorusunda biz işaretlemediysek ve zaten seçiliyse kullanıcıya bırak
      if (q.kind === "radio" && !a.tried.size && q.options.some((o) => o.el.checked)) continue;
      const i = await chooseIndex(q, a.tried);
      if (i < 0) { log("Soru için tüm seçenekler denendi, siz bakın"); a.at = Date.now() + 60000; attempts.set(key, a); continue; }
      a.tried.add(i); a.at = Date.now(); attempts.set(key, a);
      const opt = q.options[i];
      if (opt.kind === "radio") {
        const lab = opt.el.labels?.[0] || opt.el.closest("label");
        realClick(lab && visible(lab) ? lab : opt.el);
        if (!opt.el.checked) { opt.el.checked = true; }
        opt.el.dispatchEvent(new Event("input", { bubbles: true }));
        opt.el.dispatchEvent(new Event("change", { bubbles: true }));
        await new Promise((r) => setTimeout(r, 400));
        const s = findSubmit(q.root);
        if (s) realClick(s);
      } else {
        realClick(opt.el);
      }
      log(`Soru cevaplandı: “${opt.label.slice(0, 50)}”`);
      acted = true;
    }
    return acted;
  }

  // ---------- onay kutuları ve devam düğmeleri ----------
  function tickConfirmBoxes() {
    let acted = false;
    for (const c of document.querySelectorAll('input[type="checkbox"]')) {
      if (c.checked || ours(c) || c.disabled) continue;
      const lab = c.labels?.[0] || c.closest("label");
      const t = norm((lab && lab.innerText) || c.getAttribute("aria-label") || c.parentElement?.innerText || "");
      if (!CONFIRM_BOX.test(t) || t.length > 200) continue;
      if (!visible(c) && !(lab && visible(lab))) continue;
      realClick(lab && visible(lab) ? lab : c);
      if (!c.checked) { c.checked = true; c.dispatchEvent(new Event("change", { bubbles: true })); }
      log("Onay kutusu işaretlendi");
      acted = true;
    }
    return acted;
  }

  const clickedAt = new WeakMap();
  function pressContinue(v, phase) {
    for (const b of clickables()) {
      const t = norm(label(b));
      if (!t || EXCLUDE.test(t) || !CONTINUE.test(t)) continue;
      if (Date.now() - (clickedAt.get(b) || 0) < 5000) continue;
      // Video sürerken sadece açılır pencere / videonun üstündeki düğmeler: sayfadaki
      // kalıcı "Devam" düğmesine basıp videoyu atlamasın.
      const popup = inModal(b) || overVideo(b, v);
      if (!popup && !(phase.has && phase.ended)) continue;
      if (!popup && NEXT.test(t)) continue; // bitmiş videoda bunu sonraki-video adımı yapar
      clickedAt.set(b, Date.now());
      realClick(b);
      log(`“${label(b).slice(0, 40)}” tıklandı`);
      return true;
    }
    return false;
  }

  function pressNext(phase) {
    if (!phase.has || !phase.ended) return false;
    if (vs.nextTries >= 3 || Date.now() - vs.lastNextAt < 8000) return false;
    const btn = clickables().find((b) => { const t = norm(label(b)); return t && NEXT.test(t) && !EXCLUDE.test(t); });
    if (!btn) return false;
    vs.nextTries++; vs.lastNextAt = Date.now();
    realClick(btn);
    log(`Video bitti → “${label(btn).slice(0, 40)}”`);
    return true;
  }

  // ---------- durum rozeti (yalnızca üst çerçevede) ----------
  let badge = null, badgeMsg = "", badgeTimer = null;
  function log(msg) {
    if (TOP) showBadge(msg);
    else chrome.runtime.sendMessage({ type: "autoLog", msg }).catch(() => {});
  }
  function showBadge(msg) {
    if (!on) return;
    if (!badge) {
      badge = document.createElement("div");
      badge.className = "hi-auto-badge";
      badge.title = "Hızlı İzle otomatik mod – kapatmak için eklenti simgesine tıklayın";
      document.documentElement.append(badge);
    }
    if (msg) badgeMsg = msg;
    badge.textContent = "🤖 Otomatik mod" + (badgeMsg ? " · " + badgeMsg : "");
    clearTimeout(badgeTimer);
    badgeTimer = setTimeout(() => { badgeMsg = ""; if (badge) badge.textContent = "🤖 Otomatik mod"; }, 6000);
  }
  function hideBadge() { badge?.remove(); badge = null; }

  // ---------- ana döngü ----------
  let busy = false, lastStatus = "";
  async function tick() {
    if (!on || busy) return;
    if (document.querySelector(".hi-overlay")) return; // görsel özet ekranı açıkken karışma
    busy = true;
    try {
      const v = findVideo();
      const phase = videoPhase(v);

      // "İzledim" onayı yalnızca video gerçekten bittiyse (veya sayfada video yoksa)
      const acted = (await answerQuestions()) || ((!phase.has || phase.ended) && tickConfirmBoxes()) || pressContinue(v, phase);
      if (!acted) pressNext(phase);

      if (v && !v.ended && !atEnd(v)) {
        // Yeni video başlamadıysa başlat; site durdurduysa ve açık pencere kalmadıysa devam ettir
        const fresh = v.paused && v.currentTime < 0.5 && !vs.autoPlayed && Date.now() - lastUserInput > 1500;
        if (fresh || (v.paused && vs.sitePaused && !acted && !findQuestions().length)) {
          vs.autoPlayed = true;
          if (await tryPlay(v)) vs.sitePaused = false;
        }
        const st = `Video %${Math.round(phase.cov * 100)} izlendi`;
        if (TOP && st !== lastStatus && !badgeMsg) { lastStatus = st; showBadge(); badge && (badge.textContent = "🤖 Otomatik mod · " + st); }
      } else if (v && phase.atEnd && phase.cov < MIN_COVERAGE && Date.now() - (vs.warned || 0) > 15000) {
        vs.warned = Date.now();
        log(`Video sona sarılmış ama yalnızca %${Math.round(phase.cov * 100)} izlenmiş, geçilmiyor`);
      }
    } catch (e) {
      console.warn("[Hızlı İzle otomatik]", e);
    } finally {
      busy = false;
    }
  }

  function setOn(val) {
    on = !!val;
    clearInterval(timer);
    if (on) { timer = setInterval(tick, TICK_MS); if (TOP) showBadge("açıldı"); tick(); }
    else hideBadge();
  }

  chrome.storage.local.get(["autoMode", "autoAI", "lastRate"]).then((s) => {
    useAI = s.autoAI !== false;
    lastRate = s.lastRate || null;
    setOn(s.autoMode);
  });
  chrome.storage.onChanged.addListener((c, area) => {
    if (area !== "local") return;
    if (c.autoMode) setOn(c.autoMode.newValue);
    if (c.autoAI) useAI = c.autoAI.newValue !== false;
    if (c.lastRate) lastRate = c.lastRate.newValue || null;
  });

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === "autoVideoStateRelay") {
      if (!findVideo()) remote = { ...msg.state, at: Date.now() };
    } else if (msg?.type === "autoLogRelay" && TOP) {
      showBadge(msg.msg);
    } else if (msg?.type === "rate" && TOP) {
      chrome.storage.local.set({ lastRate: msg.rate }).catch(() => {});
    }
  });
})();
