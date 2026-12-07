/* INDEPENDENT — demo check that the head of the ТОО / ИП is the person on the ID card (partner.html, step 6).
   Everything runs in the applicant's browser, nothing is sent while checking:
   - finding the face + 468 face points + blink: BlazeFace and FaceMesh (Google MediaPipe, Apache-2.0),
     run by the Human library 3.3.6 (Vladimir Mandic, MIT) — vendor/human
   - face "fingerprint" (128 numbers): dlib face recognition ResNet (Davis King, public domain; 99.38% on LFW),
     run by face-api 1.7.15 (Vladimir Mandic, MIT) — vendor/face-api
   All files are kept in this site (no CDN). The face photos never leave the device: only the result
   (match / no match, similarity, blink) goes into the application. A hint for the administrator, not proof. */
(function () {
  "use strict";

  const $ = (s, r) => (r || document).querySelector(s);
  const root = $("#ptFace");
  if (!root) return;

  const HUMAN = new URL("vendor/human/", document.baseURI).href;
  const FACEAPI = new URL("vendor/face-api/", document.baseURI).href;
  // distance between two fingerprints: same person ≈ 0.3–0.4, different people ≈ 0.6–0.9 (dlib uses 0.6);
  // stricter here so that a look-alike does not pass
  const MATCH = 0.5;
  const state = { id: null, selfie: null, status: "not_done", distance: null, blink: false, busy: false, idOwn: false };

  /* ---------- the networks: loaded once, only on this page ---------- */
  let netsP = null;
  function loadNets() {
    if (!netsP) {
      netsP = Promise.all([
        import(HUMAN + "human.esm.js").then(async (m) => {
          const human = new m.Human({
            backend: "webgl", modelBasePath: HUMAN + "models/", debug: false, warmup: "none", cacheModels: true,
            filter: { enabled: true, equalization: false, flip: false },
            face: {
              enabled: true,
              detector: { modelPath: "blazeface.json", rotation: true, maxDetected: 3, minConfidence: 0.3, return: false },
              mesh: { enabled: true, modelPath: "facemesh.json" },
              iris: { enabled: false }, attention: { enabled: false }, description: { enabled: false },
              emotion: { enabled: false }, antispoof: { enabled: false }, liveness: { enabled: false }, gear: { enabled: false }
            },
            body: { enabled: false }, hand: { enabled: false }, object: { enabled: false }, gesture: { enabled: false }, segmentation: { enabled: false }
          });
          await human.load();
          return human;
        }),
        import(FACEAPI + "face-api.esm.js").then(async (fa) => {
          await fa.tf.setBackend("webgl");
          await fa.tf.ready();
          await fa.nets.faceRecognitionNet.loadFromUri(FACEAPI + "model/");
          return fa;
        })
      ]).then(([human, fa]) => ({ human, fa }));
      netsP.catch(() => { netsP = null; });
    }
    return netsP;
  }

  /* ---------- face helpers ---------- */
  const area = (f) => f.box[2] * f.box[3];
  const withMesh = (r) => (r.face || []).filter((f) => f.mesh && f.mesh.length >= 468);
  const avg = (mesh, ids) => [ids.reduce((s, i) => s + mesh[i][0], 0) / ids.length, ids.reduce((s, i) => s + mesh[i][1], 0) / ids.length];
  // eye openness (MediaPipe FaceMesh point numbers): eyelid gap / eye width, both eyes
  function eyes(mesh) {
    const d = (a, b) => Math.hypot(mesh[a][0] - mesh[b][0], mesh[a][1] - mesh[b][1]);
    return (d(159, 145) / d(33, 133) + d(386, 374) / d(362, 263)) / 2;
  }
  // the face straightened by the eyes and cut to 150×150 — the input the dlib network expects
  function aligned(src, mesh, size) {
    const L = avg(mesh, [33, 133, 159, 145]), R = avg(mesh, [362, 263, 386, 374]), M = avg(mesh, [13, 14, 78, 308]);
    const ang = Math.atan2(R[1] - L[1], R[0] - L[0]), eye = [(L[0] + R[0]) / 2, (L[1] + R[1]) / 2];
    const side = Math.hypot(R[0] - L[0], R[1] - L[1]) * 2.6;
    const c = document.createElement("canvas");
    c.width = c.height = size;
    const g = c.getContext("2d");
    g.translate(size / 2, size / 2); g.rotate(-ang); g.scale(size / side, size / side);
    g.translate(-(eye[0] + (M[0] - eye[0]) * 0.45), -(eye[1] + (M[1] - eye[1]) * 0.45));
    g.drawImage(src, 0, 0);
    return c;
  }
  async function fingerprint(src, face) {
    const { fa } = await loadNets();
    const d = await fa.computeFaceDescriptor(aligned(src, face.mesh, 150));
    return Array.from(d);
  }
  // what is shown and sent: a wider 256 px crop around the face
  function photo(src, face) {
    const c = aligned(src, face.mesh, 256);
    return new Promise((resolve) => c.toBlob((b) => resolve({ blob: b, url: c.toDataURL("image/jpeg", 0.85) }), "image/jpeg", 0.85));
  }
  function fileToCanvas(file, max) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement("canvas");
        c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url); resolve(c);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("image")); };
      img.src = url;
    });
  }
  function part(src, x, y, w, h) {
    const c = document.createElement("canvas");
    c.width = Math.round(src.width * w); c.height = Math.round(src.height * h);
    c.getContext("2d").drawImage(src, src.width * x, src.height * y, c.width, c.height, 0, 0, c.width, c.height);
    return c;
  }

  /* ---------- UI ---------- */
  const idInfo = $("#ptFaceIdInfo"), idImg = $("#ptFaceIdImg"), consent = $("#ptFaceConsent"), go = $("#ptFaceGo");
  const cam = $("#ptFaceCam"), video = $("#ptFaceVideo"), tip = $("#ptFaceTip"), out = $("#ptFaceResult"), skip = $("#ptFaceSkip");
  const setInfo = (el, text, cls) => { el.textContent = text; el.className = "pt-note" + (cls ? " " + cls : ""); };
  function refresh() {
    go.disabled = !state.id || !consent.checked || state.busy;
    go.textContent = state.status === "match" || state.status === "no_match" ? "Пройти сверку ещё раз" : "Пройти сверку";
    skip.hidden = state.status === "match" || state.status === "skipped";
  }

  // 1. the face on the ID card: from the uploaded ID (if it is a photo) or a separate photo of the front side
  async function useIdFile(file) {
    if (!file || !/^image\/(jpeg|png)$/.test(file.type)) {
      if (file) setInfo(idInfo, "Для сверки нужна фотография лицевой стороны (JPG или PNG). Сфотографируйте удостоверение кнопкой ниже.", "bad");
      return;
    }
    state.busy = true; refresh();
    setInfo(idInfo, "Ищем лицо на удостоверении… (первый раз загружаются нейросети, 5–20 секунд)");
    try {
      const { human } = await loadNets();
      const full = await fileToCanvas(file, 1600);
      // the photo on a Kazakh ID card is on the left: if the whole card does not work, look there
      let best = null, src = full;
      for (const c of [full, part(full, 0, 0, 0.55, 1), part(full, 0, 0.1, 0.45, 0.8)]) {
        const faces = withMesh(await human.detect(c)).sort((a, b) => area(b) - area(a));
        if (faces.length) { best = faces[0]; src = c; break; }
      }
      if (!best) throw new Error("noface");
      const [fp, ph] = await Promise.all([fingerprint(src, best), photo(src, best)]);
      state.id = { fp, blob: ph.blob, url: ph.url };
      idImg.src = ph.url; idImg.hidden = false;
      setInfo(idInfo, "Лицо на удостоверении найдено ✓", "ok");
      if (state.selfie) compare();
    } catch (e) {
      state.id = null; idImg.hidden = true;
      setInfo(idInfo, e.message === "noface"
        ? "На фото не видно лица. Положите удостоверение на стол, без вспышки, и сфотографируйте ближе."
        : location.protocol === "file:"
          ? "Страница открыта как файл, а так браузер не загружает нейросети. Откройте её через сайт или локальный сервер (http://localhost…)."
          : "Не получилось загрузить нейросети или открыть фото. Проверьте интернет и попробуйте ещё раз.", "bad");
    }
    state.busy = false; refresh();
  }

  // 2. a live selfie: one face in the oval, a blink, then the best frame with open eyes
  let stream = null, running = false;
  function stopCam() {
    running = false;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null; video.srcObject = null; cam.hidden = true;
  }
  async function startCam() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      cam.hidden = false; setInfo(tip, "Этот браузер не даёт доступ к камере. Откройте страницу в Chrome или Safari.", "bad"); return;
    }
    out.hidden = true; state.busy = true; refresh();
    cam.hidden = false; setInfo(tip, "Включаем камеру…");
    try {
      const { human } = await loadNets();
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
      video.srcObject = stream; await video.play();
      running = true;
      const frame = document.createElement("canvas");
      let phase = "look", open = [], closedAt = 0, startedAt = Date.now(), shot = null;
      while (running) {
        // detect on a still copy of the frame, so that the face points match the picture we keep
        frame.width = video.videoWidth || 640; frame.height = video.videoHeight || 480;
        frame.getContext("2d").drawImage(video, 0, 0, frame.width, frame.height);
        const faces = withMesh(await human.detect(frame));
        if (!running) break;
        if (!faces.length) { setInfo(tip, "Поместите лицо в овал"); await new Promise((q) => setTimeout(q, 80)); continue; }
        if (faces.length > 1) { setInfo(tip, "В кадре должен быть один человек", "bad"); continue; }
        const f = faces[0];
        if (f.box[2] < frame.width * 0.22) { setInfo(tip, "Подойдите ближе к камере"); continue; }
        const e = eyes(f.mesh);
        if (phase === "look") {
          open.push(e);
          if (open.length >= 6) { phase = "blink"; startedAt = Date.now(); }
          setInfo(tip, "Хорошо, смотрите в камеру…");
          continue;
        }
        const base = open.slice().sort((a, b) => a - b)[Math.floor(open.length / 2)];
        if (phase === "blink") {
          setInfo(tip, Date.now() - startedAt > 12000 ? "Моргните медленно, полностью закрыв глаза" : "Моргните");
          if (e < base * 0.6) { phase = "closed"; closedAt = Date.now(); }
          else if (open.length < 30) open.push(e);
          continue;
        }
        if (phase === "closed") {
          if (e > base * 0.8) { phase = "shot"; state.blink = true; setInfo(tip, "Отлично! Держите лицо в овале…", "ok"); }
          else if (Date.now() - closedAt > 2500) phase = "blink";
          continue;
        }
        // phase "shot": the most confident of three frames with open eyes
        if (e > base * 0.8) {
          if (!shot || f.score > shot.f.score) { const keep = document.createElement("canvas"); keep.width = frame.width; keep.height = frame.height; keep.getContext("2d").drawImage(frame, 0, 0); shot = { f, c: keep, n: (shot ? shot.n : 0) + 1 }; }
          else shot.n++;
        }
        if (shot && shot.n >= 3) {
          setInfo(tip, "Сравниваем…");
          const [fp, ph] = await Promise.all([fingerprint(shot.c, shot.f), photo(shot.c, shot.f)]);
          state.selfie = { fp, blob: ph.blob, url: ph.url };
          break;
        }
      }
    } catch (e) {
      setInfo(tip, e && e.name === "NotAllowedError" ? "Доступ к камере не разрешён. Разрешите камеру в настройках браузера и попробуйте ещё раз."
        : "Не получилось включить камеру или нейросети. Попробуйте ещё раз.", "bad");
      if (stream) stream.getTracks().forEach((t) => t.stop());
      stream = null; running = false;
      state.busy = false; refresh();
      return;
    }
    const got = !!(running && state.selfie);
    stopCam();
    state.busy = false; refresh();
    if (got) compare();
  }

  // 3. distance between the two fingerprints → "same person or not" + a percentage people understand
  async function compare() {
    if (!state.id || !state.selfie) return;
    const { fa } = await loadNets();
    const d = fa.euclideanDistance(state.id.fp, state.selfie.fp);
    state.distance = Math.round(d * 1000) / 1000;
    state.status = d < MATCH ? "match" : "no_match";
    const pct = percent(d);
    out.hidden = false;
    out.className = "pt-face-result " + (state.status === "match" ? "ok" : "bad");
    out.innerHTML = `<p><b>${state.status === "match" ? "Лицо совпадает с удостоверением ✓" : "Не похоже на фото в удостоверении"}</b> · сходство ${pct}%</p>
      <p class="pt-face-wiped">Фото лица и селфи удалены сразу после сверки ✓</p>
      ${state.status === "match" ? "" : "<p class=\"pt-help\">Сфотографируйте удостоверение ещё раз при хорошем свете или повторите селфи. Если не получается — нажмите «Пропустить», заявку проверит администратор.</p>"}`;
    wipe();
    refresh();
  }
  // the verdict is made: the face pictures are dropped from the page right away. Only the ID face's
  // 128 numbers stay in memory until the page is closed, so «Пройти сверку ещё раз» works without a new photo
  function wipe() {
    if (state.id) { state.id.blob = null; state.id.url = null; }
    state.selfie = null;
    idImg.removeAttribute("src"); idImg.hidden = true;
    if (state.id) setInfo(idInfo, "Лицо на удостоверении найдено ✓ (фото удалено после сверки)", "ok");
  }
  // distance 0.3 → 100%, 0.5 (threshold) → 67%, 0.6 → 50%, 0.9 → 0%
  const percent = (d) => Math.round(100 * Math.max(0, Math.min(1, (0.9 - d) / 0.6)));

  /* ---------- events ---------- */
  const docId = document.querySelector('[name="doc_id"]');
  if (docId) docId.addEventListener("change", () => { const f = docId.files && docId.files[0]; if (f && /^image\//.test(f.type) && !state.idOwn) useIdFile(f); });
  ["#ptFaceIdCam", "#ptFaceIdFile"].forEach((s) => $(s).addEventListener("change", (e) => {
    const f = e.target.files && e.target.files[0];
    e.target.value = "";
    if (f) { state.idOwn = true; useIdFile(f); }
  }));
  consent.addEventListener("change", refresh);
  go.addEventListener("click", () => { if (!go.disabled) startCam(); });
  $("#ptFaceStop").addEventListener("click", () => { stopCam(); state.busy = false; refresh(); });
  skip.addEventListener("click", () => {
    stopCam(); state.busy = false;
    state.status = "skipped";
    out.hidden = false; out.className = "pt-face-result";
    out.innerHTML = "<p><b>Сверка пропущена.</b> Администратор сравнит удостоверение с данными заявки сам.</p>";
    refresh();
  });
  // start loading the networks early, while the applicant is still filling in the form
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver((en) => { if (en.some((x) => x.isIntersecting)) { io.disconnect(); loadNets().catch(() => {}); } }, { rootMargin: "600px" });
    io.observe(root);
  }
  refresh();

  /* ---------- what partner.js puts into the application ---------- */
  window.PartnerFace = {
    result() {
      const done = (state.status === "match" || state.status === "no_match") && consent.checked;
      return {
        check: {
          status: done || state.status === "skipped" ? state.status : "not_done",
          similarity: done ? percent(state.distance) / 100 : null, distance: done ? state.distance : null, threshold: MATCH,
          blink: state.blink, consent: consent.checked, demo: true,
          model: "BlazeFace + FaceMesh (Google MediaPipe) via Human 3.3.6; dlib ResNet via face-api 1.7.15"
        },
        // the face photos never leave the device: only the result above goes into the application
        files: []
      };
    },
    // for tests: compare two image files without the camera
    async _compareFiles(a, b) { await useIdFile(a); const { human } = await loadNets(); const c = await fileToCanvas(b, 1600); const f = withMesh(await human.detect(c)).sort((x, y) => area(y) - area(x))[0]; if (!f) return null; const [fp, ph] = await Promise.all([fingerprint(c, f), photo(c, f)]); state.selfie = { fp, blob: ph.blob, url: ph.url }; consent.checked = true; await compare(); return this.result().check; }
  };
})();
