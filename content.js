(() => {
  if (window.__hizliIzleLoaded) return;
  window.__hizliIzleLoaded = true;

  const MAX_RATE = 16; // Chrome'un izin verdiği en yüksek oynatma hızı
  let forcedRate = null;
  let activeJob = null;

  const pad = (n) => String(n).padStart(2, "0");
  const fmt = (s) => {
    s = Math.max(0, Math.floor(s));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return h ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Sayfadaki en büyük, süresi belli olan videoyu bul
  function findVideo() {
    const area = (v) => { const r = v.getBoundingClientRect(); return r.width * r.height; };
    const vids = [...document.querySelectorAll("video")]
      .filter((v) => v.duration > 0 && isFinite(v.duration));
    if (!vids.length) return null;
    return vids.sort((a, b) => area(b) - area(a))[0];
  }

  // Hızı ayarla; site (ör. YouTube) hızı geri alırsa tekrar uygula
  function setRate(v, rate) {
    rate = Math.min(MAX_RATE, Math.max(0.25, rate));
    forcedRate = rate === 1 ? null : rate;
    if (!v.__hiRateBound) {
      v.__hiRateBound = true;
      v.addEventListener("ratechange", () => {
        if (forcedRate && Math.abs(v.playbackRate - forcedRate) > 0.01) v.playbackRate = forcedRate;
      });
    }
    v.playbackRate = rate;
    return v.playbackRate;
  }

  // Belirli bir saniyeye git ve karenin çizilebilir olmasını bekle
  function seekTo(v, t) {
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        v.removeEventListener("seeked", onSeeked);
        clearTimeout(timeout);
        resolve();
      };
      const onSeeked = () => {
        const check = () => (v.readyState >= 2 ? setTimeout(finish, 40) : setTimeout(check, 50));
        check();
      };
      const timeout = setTimeout(finish, 5000);
      v.addEventListener("seeked", onSeeked);
      v.currentTime = t;
    });
  }

  // Video boyunca eşit aralıklarla kare topla
  async function capture(v, count, onProgress, job) {
    const dur = v.duration;
    const wasPaused = v.paused, origTime = v.currentTime, origMuted = v.muted;
    v.pause();
    v.muted = true;
    const W = 640;
    const H = Math.round((W * (v.videoHeight || 9)) / (v.videoWidth || 16));
    const frames = [];
    try {
      for (let i = 0; i < count; i++) {
        if (job.aborted) break;
        const t = Math.min(dur - 0.1, ((i + 0.5) * dur) / count);
        await seekTo(v, t);
        const c = document.createElement("canvas");
        c.width = W;
        c.height = H;
        c.getContext("2d").drawImage(v, 0, 0, W, H);
        frames.push({ canvas: c, time: t });
        onProgress(i + 1, count);
      }
    } finally {
      await seekTo(v, origTime);
      v.muted = origMuted;
      if (!wasPaused) v.play().catch(() => {});
    }
    return frames;
  }

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function buildOverlay() {
    const root = el("div", "hi-overlay");
    const box = el("div", "hi-box");

    const header = el("div", "hi-header");
    const title = el("div", "hi-title", "Hızlı İzle");
    const close = el("button", "hi-btn hi-close", "✕");
    close.title = "Kapat (Esc)";
    header.append(title, close);

    const stage = el("div", "hi-stage");
    const canvas = el("canvas", "hi-canvas");
    const loading = el("div", "hi-loading");
    const loadText = el("div", "hi-loadtext", "Hazırlanıyor…");
    const bar = el("div", "hi-loadbar");
    const barFill = el("div", "hi-loadfill");
    bar.append(barFill);
    const cancel = el("button", "hi-btn", "İptal");
    loading.append(loadText, bar, cancel);
    stage.append(canvas, loading);

    const controls = el("div", "hi-controls");
    const play = el("button", "hi-btn hi-play", "⏸");
    const range = el("input", "hi-range");
    range.type = "range";
    range.min = 0;
    range.value = 0;
    const time = el("div", "hi-time", "0:00");
    const go = el("button", "hi-btn hi-go", "Bu ana git");
    controls.append(play, range, time, go);

    const hint = el("div", "hi-hint", "Boşluk: oynat/duraklat · ← →: kare kare · Görüntüye tıkla: videoda o ana git · Esc: kapat");

    box.append(header, stage, controls, hint);
    root.append(box);
    document.documentElement.append(root);
    return { root, title, close, canvas, loading, barFill, loadText, cancel, controls, hint, play, range, time, go };
  }

  async function startSummary(v, frameCount, seconds) {
    if (activeJob) return;
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});

    const ui = buildOverlay();
    const job = { aborted: false };
    activeJob = job;
    ui.controls.style.display = "none";
    ui.hint.style.display = "none";

    let raf = null, playing = false, idx = 0, frames = [], startTs = 0, startIdx = 0, ctx = null, frameMs = 100;

    const teardown = () => {
      job.aborted = true;
      cancelAnimationFrame(raf);
      document.removeEventListener("keydown", onKey, true);
      ui.root.remove();
      activeJob = null;
    };

    function show(i) {
      idx = i;
      ctx.drawImage(frames[i].canvas, 0, 0);
      ui.range.value = i;
      ui.time.textContent = `${fmt(frames[i].time)} / ${fmt(v.duration)}`;
    }
    function loop(ts) {
      const i = startIdx + Math.floor(Math.max(0, ts - startTs) / frameMs);
      if (i >= frames.length) { show(frames.length - 1); pause(); return; }
      if (i !== idx) show(i);
      raf = requestAnimationFrame(loop);
    }
    function playFn() {
      if (idx >= frames.length - 1) idx = 0;
      playing = true;
      ui.play.textContent = "⏸";
      startIdx = idx;
      startTs = performance.now();
      show(idx);
      raf = requestAnimationFrame(loop);
    }
    function pause() {
      playing = false;
      ui.play.textContent = "▶";
      cancelAnimationFrame(raf);
    }
    const togglePlay = () => (playing ? pause() : playFn());

    function onKey(e) {
      if (e.key === "Escape") teardown();
      else if (frames.length && ctx) {
        if (e.key === " ") togglePlay();
        else if (e.key === "ArrowRight") { pause(); show(Math.min(frames.length - 1, idx + 1)); }
        else if (e.key === "ArrowLeft") { pause(); show(Math.max(0, idx - 1)); }
        else return;
      } else return;
      e.preventDefault();
      e.stopPropagation();
    }

    ui.close.onclick = teardown;
    ui.cancel.onclick = teardown;
    document.addEventListener("keydown", onKey, true);

    try {
      frames = await capture(v, frameCount, (i, n) => {
        ui.barFill.style.width = (i / n) * 100 + "%";
        ui.loadText.textContent = `Kareler toplanıyor: ${i} / ${n}`;
      }, job);
    } catch (err) {
      ui.loadText.textContent = "Hata: " + err.message;
      return;
    }
    if (job.aborted) return;
    if (!frames.length) { ui.loadText.textContent = "Kare alınamadı."; return; }

    ui.loading.style.display = "none";
    ui.controls.style.display = "";
    ui.hint.style.display = "";
    ui.canvas.width = frames[0].canvas.width;
    ui.canvas.height = frames[0].canvas.height;
    ctx = ui.canvas.getContext("2d");
    frameMs = (seconds * 1000) / frames.length;
    ui.range.max = frames.length - 1;
    ui.title.textContent =
      `${fmt(v.duration)} video → ${seconds} sn · ${frames.length} kare (her ${Math.round(v.duration / frames.length)} sn'den bir)`;

    ui.play.onclick = togglePlay;
    ui.range.oninput = () => { pause(); show(+ui.range.value); };
    const jump = () => {
      const t = frames[idx].time;
      teardown();
      v.currentTime = t;
      v.play().catch(() => {});
    };
    ui.go.onclick = jump;
    ui.canvas.onclick = jump;
    ui.canvas.title = "Tıkla: videoda bu ana git";

    playFn();
  }

  // =====================================================================
  //  YAZILI ÖZET
  //  1) YouTube'da altyazı varsa onu alır (anında).
  //  2) Yoksa videoyu baştan sona oynatıp sesini kaydeder, 5 dakikalık
  //     parçalar halinde yazıya döktürür (Whisper uyumlu API).
  //  3) Zaman damgalı metni yapay zekâya özetletir.
  // =====================================================================

  let textJob = null;
  const CHUNK_SEC = 300; // her ses parçası en fazla 5 dk gerçek kayıt

  const bg = (msg) => chrome.runtime.sendMessage(msg).catch((e) => ({ ok: false, error: e.message }));
  const parseTs = (s) => s.split(":").reduce((a, b) => a * 60 + +b, 0);

  function videoKey() {
    try {
      const u = new URL(location.href);
      if (/(^|\.)youtube\.com$/.test(u.hostname) && u.searchParams.get("v")) return "yt:" + u.searchParams.get("v");
      u.hash = "";
      return u.href;
    } catch {
      return location.href;
    }
  }

  function blobToB64(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(",")[1] || "");
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }

  // Kaydı 16 kHz mono WAV'a çevir (Gemini webm kabul etmiyor; 5 dk ≈ 9.6 MB)
  async function toWav(blob) {
    const RATE = 16000;
    const ac = new AudioContext();
    let decoded;
    try {
      decoded = await ac.decodeAudioData(await blob.arrayBuffer());
    } finally {
      ac.close().catch(() => {});
    }
    const len = Math.max(1, Math.ceil(decoded.duration * RATE));
    const off = new OfflineAudioContext(1, len, RATE);
    const src = off.createBufferSource();
    src.buffer = decoded;
    src.connect(off.destination);
    src.start();
    const pcm = (await off.startRendering()).getChannelData(0);

    const buf = new ArrayBuffer(44 + pcm.length * 2);
    const dv = new DataView(buf);
    const str = (o, s) => [...s].forEach((c, i) => dv.setUint8(o + i, c.charCodeAt(0)));
    str(0, "RIFF"); dv.setUint32(4, 36 + pcm.length * 2, true); str(8, "WAVE");
    str(12, "fmt "); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
    dv.setUint32(24, RATE, true); dv.setUint32(28, RATE * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true);
    str(36, "data"); dv.setUint32(40, pcm.length * 2, true);
    for (let i = 0; i < pcm.length; i++) {
      const s = Math.max(-1, Math.min(1, pcm[i]));
      dv.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return new Blob([buf], { type: "audio/wav" });
  }

  // HTML içindeki "anahtar":[ ... ] JSON dizisini parantez sayarak çıkar
  function extractJsonArray(text, key) {
    const i = text.indexOf(`"${key}":[`);
    if (i < 0) return null;
    const start = text.indexOf("[", i);
    let depth = 0, inStr = false, esc = false;
    for (let j = start; j < text.length; j++) {
      const c = text[j];
      if (inStr) {
        if (esc) esc = false;
        else if (c === "\\") esc = true;
        else if (c === '"') inStr = false;
        continue;
      }
      if (c === '"') inStr = true;
      else if (c === "[") depth++;
      else if (c === "]" && --depth === 0) return JSON.parse(text.slice(start, j + 1));
    }
    return null;
  }

  async function youtubeCaptions(lang) {
    if (!/(^|\.)youtube\.com$/.test(location.hostname)) return null;
    const html = await (await fetch(location.href, { credentials: "include" })).text();
    const tracks = extractJsonArray(html, "captionTracks");
    if (!tracks?.length) return null;
    const want = lang && lang !== "auto" ? lang : "";
    const manual = tracks.filter((t) => t.kind !== "asr");
    const pick =
      manual.find((t) => want && t.languageCode?.startsWith(want)) || manual[0] ||
      tracks.find((t) => want && t.languageCode?.startsWith(want)) || tracks[0];
    const res = await fetch(pick.baseUrl + "&fmt=json3", { credentials: "include" });
    const txt = await res.text();
    if (!txt.trim()) return null; // YouTube bazen boş döner → ses yöntemine geç
    const data = JSON.parse(txt);
    const lines = [];
    for (const ev of data.events || []) {
      if (!ev.segs) continue;
      const s = ev.segs.map((x) => x.utf8 || "").join("").replace(/\s+/g, " ").trim();
      if (s) lines.push({ t: (ev.tStartMs || 0) / 1000, text: s });
    }
    return lines.length ? lines : null;
  }

  // Videoyu baştan sona oynatıp sesini parça parça yazıya döktür
  async function listenAudio(v, cfg, ui, job) {
    const rate = cfg.listenRate;
    const prevForced = forcedRate, prevRate = v.playbackRate, origTime = v.currentTime;
    const results = [], pending = [];
    let done = 0, total = 0, failed = 0, firstError = null;

    if (v.muted) v.muted = false;
    if (v.volume === 0) v.volume = 1;
    ui.setStatus("Video başa sarılıyor…", 0);
    await seekTo(v, 0);
    setRate(v, rate);
    await v.play().catch(() => {});

    // 1. yol: videonun kendi sesini al. Video başka sunucudan geliyorsa tarayıcı izin vermez
    // → 2. yol: sekmenin tüm sesini yakala (tabCapture).
    let audio, stopTabCapture = null;
    try {
      const stream = v.captureStream();
      for (let k = 0; k < 40 && !stream.getAudioTracks().length; k++) await sleep(100);
      if (!stream.getAudioTracks().length) throw new Error("Videoda ses parçası bulunamadı.");
      audio = new MediaStream(stream.getAudioTracks());
    } catch (e) {
      if (!/cross-origin|SecurityError/i.test(e.name + " " + e.message)) throw e;
      ui.setStatus("Sekme sesi yakalanıyor…", 0);
      const r = await bg({ type: "tabStreamId" });
      if (!r?.ok) {
        v.pause();
        throw new Error(
          "Sekme sesi yakalanamadı. Eklenti simgesine tıklayıp \"Yazılı özet oluştur\" butonuyla tekrar başlatın. (" + r?.error + ")"
        );
      }
      const s = await navigator.mediaDevices.getUserMedia({
        audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: r.id } },
        video: false
      });
      // Sekme yakalanınca Chrome sesi hoparlörden keser; dinleyebilmek için geri veriyoruz
      const ac = new AudioContext();
      ac.createMediaStreamSource(s).connect(ac.destination);
      audio = s;
      stopTabCapture = () => { s.getTracks().forEach((t) => t.stop()); ac.close().catch(() => {}); };
    }
    const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : "audio/webm";

    let chunkNo = 0;
    const startChunk = () => {
      const c = { no: chunkNo++, startT: v.currentTime, parts: [] };
      c.rec = new MediaRecorder(audio, { mimeType: mime, audioBitsPerSecond: 32000 });
      c.rec.ondataavailable = (e) => e.data.size && c.parts.push(e.data);
      c.stopped = new Promise((r) => (c.rec.onstop = r));
      c.rec.start();
      if (v.paused) c.rec.pause();
      return c;
    };
    const finishChunk = (c) => {
      if (c.rec.state !== "inactive") c.rec.stop();
      total++;
      pending.push((async () => {
        await c.stopped;
        let blob = new Blob(c.parts, { type: mime });
        if (blob.size < 3000) { done++; return; } // sessiz/boş parça
        try {
          if (cfg.sttProvider === "gemini") blob = await toWav(blob);
          const r = await bg({ type: "transcribe", b64: await blobToB64(blob), mime: blob.type });
          if (!r?.ok) throw new Error(r?.error || "Yazıya dökme başarısız");
          const segs = r.segments?.length ? r.segments : [{ start: 0, text: r.text || "" }];
          results[c.no] = segs
            .map((s) => ({ t: c.startT + s.start * rate, text: (s.text || "").trim() }))
            .filter((s) => s.text);
        } catch (e) {
          failed++;
          firstError = firstError || e;
        } finally {
          done++;
        }
      })());
    };

    let cur = startChunk();
    const onPause = () => cur.rec.state === "recording" && cur.rec.pause();
    const onPlay = () => cur.rec.state === "paused" && cur.rec.resume();
    v.addEventListener("pause", onPause);
    v.addEventListener("play", onPlay);

    try {
      let recSec = 0, last = performance.now();
      await new Promise((resolve) => {
        const tick = setInterval(() => {
          const now = performance.now();
          if (!v.paused) recSec += (now - last) / 1000;
          last = now;
          if (job.aborted || job.stop || v.ended || v.currentTime >= v.duration - 0.3) {
            clearInterval(tick);
            resolve();
            return;
          }
          if (recSec >= CHUNK_SEC) {
            recSec = 0;
            const old = cur;
            cur = startChunk(); // yenisini başlatıp eskisini kapat → arada boşluk kalmaz
            finishChunk(old);
          }
          const left = (v.duration - v.currentTime) / rate;
          ui.setStatus(
            `Dinleniyor: ${fmt(v.currentTime)} / ${fmt(v.duration)} · ${rate}x · kalan ~${fmt(left)}` +
              (total ? ` · ${done}/${total} parça yazıya döküldü` : "") +
              (v.paused ? " · DURAKLATILDI" : ""),
            v.currentTime / v.duration
          );
        }, 500);
      });
      finishChunk(cur);
    } finally {
      v.removeEventListener("pause", onPause);
      v.removeEventListener("play", onPlay);
      // Kayıtların bitmesini bekleyip sekme yakalamayı kapat
      if (stopTabCapture) setTimeout(stopTabCapture, 1500);
      v.pause();
      forcedRate = prevForced;
      v.playbackRate = prevForced || prevRate;
      v.currentTime = origTime;
    }

    if (job.aborted) return null;
    while (done < total) {
      ui.setStatus(`Son parçalar yazıya dökülüyor: ${done}/${total}`, null);
      await Promise.race([Promise.allSettled(pending), sleep(500)]);
    }
    if (failed === total && firstError) throw firstError;
    const lines = results.filter(Boolean).flat();
    if (failed) lines.push({ t: v.duration, text: `(Not: ${failed} ses parçası yazıya dökülemedi.)` });
    return lines;
  }

  // Satırları ~30 saniyelik zaman damgalı bloklara topla
  function toTranscript(lines) {
    const out = [];
    let bt = null, buf = [];
    for (const l of lines) {
      if (bt === null || l.t - bt >= 30) {
        if (buf.length) out.push(`[${fmt(bt)}] ${buf.join(" ")}`);
        bt = l.t;
        buf = [];
      }
      buf.push(l.text);
    }
    if (buf.length) out.push(`[${fmt(bt)}] ${buf.join(" ")}`);
    return out.join("\n");
  }

  // Basit Markdown → DOM (innerHTML kullanmadan; YouTube'un Trusted Types kuralına takılmaz)
  function inlineNodes(text, parent, onTime) {
    const re = /\*\*(.+?)\*\*|\[(\d{1,2}(?::\d{2}){1,2})\]/g;
    let last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) parent.append(text.slice(last, m.index));
      if (m[1]) parent.append(el("strong", null, m[1]));
      else {
        const a = el("a", "hi-ts", m[2]);
        const t = parseTs(m[2]);
        a.title = "Videoda bu ana git";
        a.onclick = () => onTime(t);
        parent.append(a);
      }
      last = re.lastIndex;
    }
    if (last < text.length) parent.append(text.slice(last));
  }

  function renderMd(md, onTime) {
    const root = el("div", "hi-md");
    let ul = null;
    for (const raw of md.split("\n")) {
      const line = raw.trimEnd();
      const li = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)/);
      if (li) {
        if (!ul) { ul = el("ul"); root.append(ul); }
        const n = el("li");
        inlineNodes(li[1], n, onTime);
        ul.append(n);
        continue;
      }
      ul = null;
      if (!line.trim() || /^[-*_]{3,}$/.test(line.trim())) continue;
      const h = line.match(/^(#{1,6})\s+(.*)/);
      const n = el(h ? (h[1].length <= 2 ? "h3" : "h4") : "p");
      inlineNodes(h ? h[2] : line, n, onTime);
      root.append(n);
    }
    return root;
  }

  function download(name, text) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    a.download = name;
    document.documentElement.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  function buildPanel() {
    const root = el("div", "hi-panel");
    const header = el("div", "hi-header");
    const title = el("div", "hi-title", "Yazılı özet");
    const close = el("button", "hi-btn hi-close", "✕");
    close.title = "Kapat";
    header.append(title, close);

    const status = el("div", "hi-pstatus", "Hazırlanıyor…");
    const bar = el("div", "hi-loadbar hi-pbar");
    const fill = el("div", "hi-loadfill");
    bar.append(fill);
    const body = el("div", "hi-pbody");

    const actions = el("div", "hi-pactions");
    const mk = (t, cls) => { const b = el("button", "hi-btn" + (cls ? " " + cls : ""), t); actions.append(b); return b; };
    const stop = mk("Durdur ve şimdiye kadarını özetle", "hi-go");
    const cancel = mk("İptal");
    const copy = mk("Kopyala");
    const dlSum = mk("Özeti indir");
    const dlTr = mk("Transkripti indir");
    const regen = mk("Yeniden oluştur");
    const settings = mk("Ayarlar");
    [stop, copy, dlSum, dlTr, regen, settings].forEach((b) => (b.style.display = "none"));

    root.append(header, status, bar, body, actions);
    document.documentElement.append(root);

    const ui = { root, title, close, status, bar, fill, body, stop, cancel, copy, dlSum, dlTr, regen, settings };
    ui.setStatus = (text, frac) => {
      status.textContent = text;
      status.classList.remove("hi-err");
      bar.style.display = frac == null ? "none" : "";
      if (frac != null) fill.style.width = Math.min(100, frac * 100) + "%";
    };
    ui.showError = (msg) => {
      status.textContent = "Hata: " + msg;
      status.classList.add("hi-err");
      bar.style.display = "none";
      stop.style.display = "none";
      settings.style.display = "";
      cancel.textContent = "Kapat";
    };
    return ui;
  }

  async function startTextSummary(v, force) {
    if (textJob) return;
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});
    const ui = buildPanel();
    const job = { aborted: false, stop: false };
    textJob = job;
    const key = "sum:" + videoKey();

    const close = () => { job.aborted = true; ui.root.remove(); textJob = null; };
    ui.close.onclick = close;
    ui.cancel.onclick = close;
    ui.stop.onclick = () => { job.stop = true; ui.stop.disabled = true; ui.stop.textContent = "Durduruluyor…"; };
    ui.settings.onclick = () => bg({ type: "openOptions" });
    const seek = (t) => { v.currentTime = t; v.play().catch(() => {}); };

    const showResult = (data) => {
      ui.setStatus(
        `${fmt(v.duration)} video · kaynak: ${data.source} · ${new Date(data.date).toLocaleString("tr-TR")}`,
        null
      );
      ui.body.replaceChildren(renderMd(data.md, seek));
      ui.stop.style.display = "none";
      ui.cancel.style.display = "none";
      [ui.copy, ui.dlSum, ui.dlTr, ui.regen].forEach((b) => (b.style.display = ""));
      const base = (document.title || "video").replace(/[\\/:*?"<>|]+/g, " ").slice(0, 80).trim();
      ui.copy.onclick = async () => {
        await navigator.clipboard.writeText(data.md).catch(() => {});
        ui.copy.textContent = "Kopyalandı ✓";
        setTimeout(() => (ui.copy.textContent = "Kopyala"), 1500);
      };
      ui.dlSum.onclick = () => download(`${base} - özet.md`, data.md);
      ui.dlTr.onclick = () => download(`${base} - transkript.txt`, data.transcript);
      ui.regen.onclick = async () => {
        close();
        await chrome.storage.local.remove(key);
        startTextSummary(v, true);
      };
    };

    try {
      if (!force) {
        const cached = (await chrome.storage.local.get(key))[key];
        if (cached) return showResult(cached);
      }
      const cfg = await bg({ type: "getConfig" });
      if (!cfg?.ok) throw new Error(cfg?.error || "Ayarlar okunamadı");
      if (!cfg.hasLlm) throw new Error("Özet için yapay zekâ API anahtarı girilmemiş. Ayarlar'dan ekleyin.");

      let lines = null, source = "";
      if (cfg.useCaptions) {
        ui.setStatus("Altyazı aranıyor…", null);
        lines = await youtubeCaptions(cfg.sttLang).catch(() => null);
        if (lines) source = "altyazı";
      }
      if (!lines) {
        if (!cfg.hasStt) throw new Error("Altyazı bulunamadı. Sesi yazıya dökmek için Ayarlar'dan ses→yazı API anahtarı ekleyin.");
        ui.stop.style.display = "";
        lines = await listenAudio(v, cfg, ui, job);
        ui.stop.style.display = "none";
        source = job.stop ? "ses (yarıda durduruldu)" : "ses";
      }
      if (job.aborted) return;
      if (!lines?.length) throw new Error("Videoda yazıya dökülecek konuşma bulunamadı.");

      const transcript = toTranscript(lines);
      ui.setStatus(`Özet yazılıyor… (${transcript.length.toLocaleString("tr-TR")} karakter metin)`, null);
      const r = await bg({ type: "summarize", transcript, title: document.title, duration: v.duration });
      if (job.aborted) return;
      if (!r?.ok) throw new Error(r?.error || "Özet oluşturulamadı");

      const data = { md: r.text, transcript, source, date: Date.now() };
      chrome.storage.local.set({ [key]: data }).catch(() => {});
      showResult(data);
    } catch (e) {
      if (!job.aborted) ui.showError(e?.message || String(e));
    }
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    const v = findVideo();
    if (!v) return; // video olmayan çerçeveler cevap vermez
    if (msg.type === "status") {
      sendResponse({ ok: true, duration: v.duration, rate: v.playbackRate });
    } else if (msg.type === "rate") {
      sendResponse({ ok: true, rate: setRate(v, msg.rate) });
    } else if (msg.type === "summary") {
      sendResponse({ ok: true });
      startSummary(v, msg.frames, msg.seconds);
    } else if (msg.type === "textSummary") {
      sendResponse({ ok: true });
      startTextSummary(v, false);
    }
  });
})();
