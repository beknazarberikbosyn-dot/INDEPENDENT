/* Server speech recognition: ElevenLabs Scribe through the Supabase function «transcribe».
   The phone records the phrase, the server turns it into text and detects the language itself.
   Kazakh works on every phone (iPhone included), and the РУС / ҚАЗ switch does not matter.

   window.STT.ready()      → true when the server can be used now (configured, online, not failing)
   window.STT.record(opts) → { stop(), cancel(), done: Promise<{ text, lang } | null> }
     opts.onStart()        recording started
     opts.onSending()      the phrase is over, waiting for the text
     opts.waitMs           stop if nobody speaks (default 8 s)
     opts.pauseMs          stop after this much silence once the person spoke (default 2 s)
     opts.maxMs            longest phrase (default 25 s)
   done resolves null when nobody spoke (nothing is sent, nothing is paid).
   It rejects with err.code: "not-allowed" | "audio-capture" | "limit" | "server". */
(function () {
  const cfg = window.IND_SUPABASE || {};
  const MR = window.MediaRecorder;
  const AC = window.AudioContext || window.webkitAudioContext;
  let downUntil = 0;   // after a failure the browser recognizer is used for a while

  // cfg.sttUrl: a local test server (tools/stt_dev_server.py) instead of Supabase
  const endpoint = () => cfg.sttUrl || (cfg.url ? cfg.url.replace(/\/+$/, "") + "/functions/v1/transcribe" : "");
  function ready() {
    return !!(endpoint() && (cfg.anonKey || cfg.sttUrl) && cfg.stt !== "off" && MR && AC &&
      navigator.mediaDevices && navigator.mediaDevices.getUserMedia) &&
      navigator.onLine !== false && Date.now() > downUntil;
  }
  function pickType() {
    const types = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"];
    for (const t of types) if (MR.isTypeSupported && MR.isTypeSupported(t)) return t;
    return "";
  }
  const fail = (code, msg) => Object.assign(new Error(msg || code), { code });

  async function send(blob) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 20000);
    try {
      const headers = { "Content-Type": blob.type || "application/octet-stream" };
      if (cfg.anonKey) headers.apikey = cfg.anonKey;
      if (/^ey/.test(cfg.anonKey || "")) headers.Authorization = "Bearer " + cfg.anonKey;
      const r = await fetch(endpoint(), { method: "POST", headers, body: blob, signal: ac.signal });
      const j = await r.json().catch(() => ({}));
      if (r.status === 429) throw fail("limit");
      if (!r.ok) throw fail("server", j.error || "http " + r.status);
      return { text: String(j.text || "").trim(), lang: String(j.lang || "") };
    } catch (e) {
      if (!e.code) e = fail("server", e.message);
      // over the limit: an hour on the browser recognizer; a failure: two minutes
      downUntil = Date.now() + (e.code === "limit" ? 3600e3 : 120e3);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  function record(o) {
    o = o || {};
    const waitMs = o.waitMs || 8000, pauseMs = o.pauseMs || 2000, maxMs = o.maxMs || 25000;
    let stream = null, rec = null, ctx = null, tick = null, chunks = [];
    let cancelled = false, stopped = false, voiced = 0, lastVoice = 0, floor = 0, floorN = 0;
    let resolve, reject;
    const done = new Promise((res, rej) => { resolve = res; reject = rej; });

    const release = () => {
      clearInterval(tick);
      if (ctx) { try { ctx.close(); } catch (e) { /* closed */ } ctx = null; }
      if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
    };
    const stop = () => {
      if (stopped) return;
      stopped = true;
      clearInterval(tick);
      if (rec && rec.state !== "inactive") { try { rec.stop(); } catch (e) { release(); resolve(null); } }
      else { release(); resolve(null); }
    };

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }
        });
      } catch (e) {
        stopped = true;
        reject(fail(e && (e.name === "NotAllowedError" || e.name === "SecurityError") ? "not-allowed" : "audio-capture"));
        return;
      }
      if (stopped) { release(); resolve(null); return; }

      const type = pickType();
      try { rec = new MR(stream, type ? { mimeType: type, audioBitsPerSecond: 32000 } : undefined); }
      catch (e) { rec = new MR(stream); }
      rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
      rec.onstop = async () => {
        release();
        // nobody spoke (or the user cancelled): send nothing, pay nothing
        if (cancelled || voiced < 4) return resolve(null);
        const blob = new Blob(chunks, { type: (rec.mimeType || type || "audio/webm").split(";")[0] });
        if (o.onSending) o.onSending();
        try { resolve(await send(blob)); } catch (e) { reject(e); }
      };
      rec.start(250);
      if (o.onStart) o.onStart();

      // Voice detection: the level of the first ~0.3 s is the room noise; speech is clearly above it.
      // Elderly people speak quietly and slowly, so the threshold is low and the pause is generous.
      try {
        ctx = new AC();
        if (ctx.state === "suspended") ctx.resume();
        const an = ctx.createAnalyser();
        an.fftSize = 1024;
        ctx.createMediaStreamSource(stream).connect(an);
        const buf = new Float32Array(an.fftSize);
        const t0 = performance.now();
        tick = setInterval(() => {
          an.getFloatTimeDomainData(buf);
          let s = 0;
          for (let i = 0; i < buf.length; i++) s += buf[i] * buf[i];
          const rms = Math.sqrt(s / buf.length), t = performance.now() - t0;
          if (t < 300) { floor += rms; floorN++; return; }
          const noise = floorN ? floor / floorN : 0.005;
          const thr = Math.min(0.05, Math.max(0.012, noise * 2.5));
          if (rms > thr) { voiced++; lastVoice = t; }
          if (voiced < 4 && t > waitMs) return stop();              // nobody spoke
          if (voiced >= 4 && t - lastVoice > pauseMs) return stop(); // a calm pause after speech
          if (t > maxMs) return stop();
        }, 50);
      } catch (e) {
        // no level meter: record a fixed stretch, the server still trims silence
        voiced = 4;
        tick = setInterval(stop, Math.min(maxMs, 7000));
      }
    })();

    return { stop, cancel() { cancelled = true; stop(); }, done };
  }

  window.STT = { ready, record };
})();
