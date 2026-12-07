/* INDEPENDENT — review of partner applications (admin.html).
   Only users listed in public.admins can read applications or change a status: the database
   checks it (RLS + review_application), this page only shows what the server lets it see. */
(function () {
  "use strict";

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const K = window.KZID;
  const CFG = window.IND_SUPABASE || {};
  const sb = CFG.url && CFG.anonKey && window.supabase ? window.supabase.createClient(CFG.url, CFG.anonKey) : null;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const day = (d) => d ? new Date(d).toLocaleDateString("ru-RU") : "—";
  const time = (d) => d ? new Date(d).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" }) : "";

  const STATUS = { new: "Новая", review: "На рассмотрении", needs_info: "Ждём уточнений", approved: "Одобрена", rejected: "Отклонена", withdrawn: "Отозвана" };
  const CATS = { grocery: "Продукты", pharmacy: "Аптека", plumber: "Сантехник", electric: "Электрик", cleaning: "Уборка", handy: "Мастер", appliance: "Ремонт техники",
    medical: "Медицина на дому", care: "Сиделка, уход", beauty: "Парикмахер", transport: "Такси, перевозки", other: "Другое" };
  const TAX = { general: "Общеустановленный", simplified: "Упрощённая декларация", patent: "Патент", retail: "Розничный налог", self_employed: "Самозанятый" };
  const RESP = { "30m": "до 30 минут", "2h": "до 2 часов", day: "в тот же день", next: "на следующий день" };
  const CARE = { callback: "перезвонит и подтвердит голосом", slow: "говорит медленно, повторяет", kk: "на казахском", relative: "оплата от родственника", door: "занесёт в квартиру", cash: "наличные" };
  const LANG = { kk: "қазақша", ru: "русский", en: "English" };
  const DOC = { reg: "Регистрация", id: "Удостоверение", licence: "Лицензия", extra: "Доп. файл", reply: "Файл из ответа", face_id: "Лицо с удостоверения", face_selfie: "Селфи для сверки" };
  const isFace = (d) => /^face_/.test(d.kind || "");
  // ОКЭД sections that fit each category (first two digits)
  const OKED_FIT = { grocery: ["47", "46", "56", "53"], pharmacy: ["47", "21", "46"], plumber: ["43"], electric: ["43", "33"], cleaning: ["81"], handy: ["43", "95", "33"],
    appliance: ["95", "33"], medical: ["86"], care: ["88", "87", "86"], beauty: ["96"], transport: ["49", "53"] };
  const cityName = (id) => (window.KZ && window.KZ.cities[id] ? window.KZ.cities[id].name.ru : id);

  let me = null, apps = [], current = null;

  /* ---------- automatic checks and score ---------- */
  function review(a) {
    const out = [], ans = a.answers || {}, docs = a.docs || [];
    const add = (ok, text, note, warn) => out.push({ ok, warn, text, note });
    let s = 0;
    // identity (the database has already refused invalid numbers; shown for the record)
    const idOk = a.legal_form === "ip" ? !!K.iinInfo(a.bin) : !!K.binInfo(a.bin);
    add(idOk, a.legal_form === "ip" ? "ИИН предпринимателя: контрольная цифра" : "БИН: контрольная цифра и формат");
    if (idOk) s += 10;
    if (a.legal_form === "too") {
      const b = K.binInfo(a.bin), d = new Date(a.reg_date + "T00:00:00Z");
      const same = b && d.getUTCFullYear() === b.year && d.getUTCMonth() + 1 === b.month;
      add(same, "Дата регистрации совпадает с месяцем в БИН", same ? "" : `в БИН: ${b ? String(b.month).padStart(2, "0") + "." + b.year : "?"}, в заявке: ${day(a.reg_date)} — возможна перерегистрация`, !same);
      if (same) s += 5;
    } else s += 5;
    const h = K.iinInfo(a.head_iin);
    add(!!h, "ИИН руководителя", h ? `${h.age} лет` : "");
    add(K.ibanValid(a.iban), "IBAN: контрольная сумма");
    const bank = K.BANKS.find(([, b]) => b === a.bik);
    add(!!bank, "БИК известного банка", bank ? (bank[0] === a.bank_name ? bank[0] : `БИК банка ${bank[0]}, указан «${a.bank_name}»`) : "банк не из списка — проверьте вручную", !bank);
    if (K.ibanValid(a.iban)) s += 10;
    // documents
    const has = (k) => docs.some((d) => d.kind === k);
    add(has("reg"), "Документ о регистрации приложен"); add(has("id"), "Удостоверение руководителя приложено");
    if (has("reg")) s += 8; if (has("id")) s += 7;
    const licNeed = (a.categories || []).some((c) => c === "pharmacy" || c === "medical");
    if (licNeed) {
      const valid = !a.license_valid_to || new Date(a.license_valid_to) > new Date();
      add(!!a.license_number && has("licence") && valid, "Лицензия для аптеки / медицины", valid ? (has("licence") ? a.license_number : "файл не приложен") : "срок истёк");
      if (a.license_number && has("licence") && valid) s += 5;
    } else s += 5;
    const extra = docs.filter((d) => d.kind === "extra").length;
    if (extra) { add(true, `Дополнительные документы: ${extra}`); s += Math.min(5, extra * 2); }
    // ОКЭД fits the categories
    const sec = (a.oked || "").slice(0, 2);
    const fits = (a.categories || []).filter((c) => OKED_FIT[c]);
    const okedOk = !fits.length || fits.some((c) => OKED_FIT[c].includes(sec)) || (a.extra_oked || "").split(/[,;\s]+/).some((x) => fits.some((c) => OKED_FIT[c].includes(x.slice(0, 2))));
    add(okedOk, "ОКЭД соответствует услугам", okedOk ? a.oked : `${a.oked} не похож на ${fits.map((c) => CATS[c]).join(", ")}`, !okedOk);
    if (okedOk) s += 5;
    // experience on the market
    const yrs = +a.years_on_market || 0;
    add(yrs >= 1, "На рынке не меньше года", `${yrs} г.`, yrs < 1);
    s += yrs >= 3 ? 10 : yrs >= 1 ? 6 : 2;
    // questionnaire
    const len = (t) => String(t || "").trim().length;
    const essay = ["why", "value", "safety", "complaints"].reduce((n, k) => n + Math.min(len(ans[k]), 400), 0);
    s += Math.round(essay / 1600 * 15);
    const dup = len(ans.why) > 40 && ans.why.trim() === String(ans.value || "").trim();
    if (dup) { add(false, "Ответы «зачем» и «польза» одинаковые", "шаблон / копипаст", true); s -= 5; }
    if (ans.elderly_experience === "yes") s += 5;
    s += { "30m": 5, "2h": 4, day: 2, next: 0 }[ans.response_time] || 0;
    s += Math.min(6, (ans.care || []).length);
    if (ans.discount) s += 2;
    if ((a.languages || []).includes("kk")) s += 2;
    if (a.website || ans.reviews) s += 3;
    // demo face check: a hint for the administrator, not proof — it does not change the score
    const fc = (a.self_check || {}).face || { status: "not_done" };
    const pct = fc.similarity != null ? ` · сходство ${Math.round(fc.similarity * 100)}%` : "";
    if (fc.status === "match") add(true, "Сверка лица (демо): совпадает с удостоверением", (fc.blink ? "моргнул(а) в камеру" : "") + pct);
    else if (fc.status === "no_match") add(false, "Сверка лица (демо): не похоже на удостоверение", "уточните у заявителя" + pct, true);
    else add(false, fc.status === "skipped" ? "Сверка лица пропущена заявителем" : "Сверку лица не проходили", "сравните удостоверение с данными вручную", true);
    const secs = (a.self_check || {}).seconds_on_form;
    if (secs != null && secs < 180) add(false, "Форма заполнена очень быстро", `${Math.round(secs / 60)} мин`, true);
    return { checks: out, score: Math.max(0, Math.min(100, s)) };
  }

  /* ---------- list ---------- */
  async function load() {
    const r = await sb.from("partner_applications").select("*").order("created_at", { ascending: false }).limit(500);
    if (r.error) { $("#adItems").innerHTML = `<p class="pt-msg bad">${esc(r.error.message)}</p>`; return; }
    apps = r.data;
    list();
  }
  function list() {
    const f = $("#adStatus").value, q = $("#adSearch").value.trim().toLowerCase();
    const rows = apps.filter((a) => (f === "all" || (f === "open" ? ["new", "review", "needs_info"].includes(a.status) : a.status === f)) &&
      (!q || [a.name, a.bin, a.applicant_email, a.contact_phone].join(" ").toLowerCase().includes(q)));
    $("#adItems").innerHTML = rows.length ? rows.map((a) => `<button type="button" class="ad-item st-${a.status}${current && current.id === a.id ? " on" : ""}" data-id="${a.id}">
        <span class="pt-badge">${esc(STATUS[a.status])}</span><b>${esc(a.name)}</b>
        <small>${a.legal_form === "ip" ? "ИП" : "ТОО"} · ${esc(a.bin)} · ${day(a.created_at)}</small>
        <small>${esc((a.categories || []).map((c) => CATS[c] || c).join(", "))} · оценка ${review(a).score}</small></button>`).join("")
      : `<p class="ad-empty">Заявок нет</p>`;
    $$(".ad-item").forEach((b) => b.addEventListener("click", () => open(b.dataset.id)));
  }
  $("#adStatus").addEventListener("change", list);
  $("#adSearch").addEventListener("input", list);

  /* ---------- one application ---------- */
  async function open(id) {
    current = apps.find((a) => a.id === id);
    if (!current) return;
    list();
    const a = current, ans = a.answers || {}, rv = review(a);
    const kv = (rows) => `<dl class="ad-kv">${rows.filter((r) => r[1] != null && r[1] !== "").map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`;
    const cls = rv.score >= 70 ? "" : rv.score >= 45 ? " mid" : " low";
    const d = $("#adDetail");
    d.innerHTML = `
      <div class="ad-head"><span class="ad-score${cls}" title="Автоматическая оценка 0–100">${rv.score}</span>
        <div><h2>${esc(a.name)}</h2><small>№ ${esc(a.id.slice(0, 8).toUpperCase())} · подана ${time(a.created_at)} · ${esc(a.applicant_email)} · <span class="pt-badge">${esc(STATUS[a.status])}</span></small></div></div>

      <h3 class="ad-sec">Автоматические проверки</h3>
      <ul class="ad-checks">${rv.checks.map((c) => `<li class="${c.ok ? "" : c.warn ? "warn" : "bad"}">${esc(c.text)}${c.note ? ` <span>— ${esc(c.note)}</span>` : ""}</li>`).join("")}</ul>

      <h3 class="ad-sec">Проверка по госреестрам (вручную)</h3>
      <p class="pt-help">Сайты госорганов не дают открытого API, поэтому сверка — вручную. Скопируйте БИН и проверьте: организация действует, руководитель тот же, нет статуса «бездействующий».</p>
      <div class="ad-reg">
        <button type="button" class="pt-btn ghost" id="adCopy">Скопировать ${a.legal_form === "ip" ? "ИИН" : "БИН"} ${esc(a.bin)}</button>
        <a href="https://kgd.gov.kz/ru/services" target="_blank" rel="noopener">КГД: сервисы → поиск налогоплательщика</a>
        <a href="https://stat.gov.kz/" target="_blank" rel="noopener">Бюро нацстатистики: поиск по БИН</a>
        <a href="https://egov.kz/" target="_blank" rel="noopener">eGov: справка о регистрации</a>
        ${(a.categories || []).some((c) => c === "pharmacy" || c === "medical") ? `<a href="https://elicense.kz/" target="_blank" rel="noopener">Е-лицензирование</a>` : ""}
      </div>

      <h3 class="ad-sec">Документы</h3>
      <div class="ad-docs" id="adDocs">${(a.docs || []).some((x) => !isFace(x)) ? (a.docs || []).map((x, i) => isFace(x) ? "" : `<a href="#" data-doc="${i}">${esc(DOC[x.kind] || x.kind)}: ${esc(x.name)} (${Math.round((x.size || 0) / 1024)} КБ)</a>`).join("") : "нет файлов"}</div>
      ${faceBlock(a)}

      <h3 class="ad-sec">Организация</h3>
      ${kv([["Форма", a.legal_form === "ip" ? "ИП" : "ТОО"], [a.legal_form === "ip" ? "ИИН" : "БИН", a.bin], ["Дата регистрации", day(a.reg_date)], ["ОКЭД", a.oked + (a.extra_oked ? " · доп.: " + a.extra_oked : "")],
        ["Налоговый режим", TAX[a.tax_regime] + (a.vat_payer ? " · плательщик НДС" : "")], ["Юр. адрес", a.legal_address], ["Факт. адрес", a.actual_address],
        ["Руководитель", `${a.head_name}${a.head_position ? ", " + a.head_position : ""} · ИИН ${a.head_iin}`], ["Контакт", `${a.contact_name}${a.contact_position ? ", " + a.contact_position : ""} · ${a.contact_phone}`],
        ["Сайт", a.website], ["Банк", `${a.bank_name} · БИК ${a.bik} · Кбе ${a.kbe}`], ["IBAN", a.iban]])}

      <h3 class="ad-sec">Услуги</h3>
      ${kv([["Категории", (a.categories || []).map((c) => CATS[c] || c).join(", ")], ["Города", (a.cities || []).map(cityName).join(", ")], ["Районы", a.districts], ["Часы", a.hours],
        ["Языки", (a.languages || []).map((l) => LANG[l] || l).join(", ")], ["Сотрудников", a.staff_count], ["Заказов в день", ans.capacity_per_day], ["На рынке", a.years_on_market + " г."],
        ["Цены", a.prices], ["Лицензия", a.license_number ? a.license_number + (a.license_valid_to ? " до " + day(a.license_valid_to) : " (бессрочная)") : ""]])}

      <h3 class="ad-sec">Анкета отбора</h3>
      ${kv([["Почему хотят на платформу", ans.why], ["Польза для пожилых", ans.value], ["Опыт с пожилыми", ans.elderly_experience === "yes" ? "Да. " + (ans.elderly_experience_text || "") : "Нет"],
        ["Безопасность клиента", ans.safety], ["Отклик на заказ", RESP[ans.response_time]], ["Готовы", (ans.care || []).map((c) => CARE[c] || c).join(", ")],
        ["Условия для пенсионеров", ans.discount], ["Жалобы и возвраты", ans.complaints], ["Отзывы", ans.reviews]])}
      ${(ans.replies || []).length ? `<h3 class="ad-sec">Ответы заявителя</h3>${ans.replies.map((r) => `<blockquote class="pt-app" style="margin:6px 0"><small>${time(r.at)}</small><br>${esc(r.text)}</blockquote>`).join("")}` : ""}

      <h3 class="ad-sec">История</h3>
      <ul class="ad-events" id="adEvents"><li><small>загрузка…</small></li></ul>

      ${["new", "review", "needs_info"].includes(a.status) || a.status === "approved" ? `
      <div class="ad-actions">
        <h3 class="ad-sec" style="margin:0">Решение</h3>
        <textarea id="adComment" maxlength="3000" placeholder="Комментарий заявителю: что дослать или почему отказ. При одобрении — необязательно.">${esc(a.admin_comment || "")}</textarea>
        <div class="pt-row">
          <label class="pt-field" style="width:150px"><span>Оценка 0–100</span><input id="adScore" type="number" min="0" max="100" value="${a.admin_score != null ? a.admin_score : rv.score}" /></label>
          ${a.status === "new" ? `<button type="button" class="pt-btn ghost" data-act="review">Взять в работу</button>` : ""}
          ${a.status !== "approved" ? `<button type="button" class="pt-btn ghost" data-act="needs_info">Запросить уточнения</button>
          <button type="button" class="pt-btn alt" data-act="approved">Одобрить</button>` : ""}
          <button type="button" class="pt-btn bad" data-act="rejected">${a.status === "approved" ? "Отключить партнёра" : "Отклонить"}</button>
        </div>
        <p class="pt-msg" id="adActMsg" role="status"></p>
      </div>` : `<p class="pt-help" style="margin-top:16px">Решение принято ${time(a.reviewed_at)}.${a.admin_comment ? " Комментарий: " + esc(a.admin_comment) : ""}</p>`}`;

    $("#adCopy").addEventListener("click", () => { navigator.clipboard && navigator.clipboard.writeText(a.bin); $("#adCopy").textContent = "Скопировано: " + a.bin; });
    $$("[data-doc]", d).forEach((l) => l.addEventListener("click", async (e) => {
      e.preventDefault();
      const doc = a.docs[+l.dataset.doc];
      const r = await sb.storage.from("partner-docs").createSignedUrl(doc.path, 300);
      if (r.error) return alert("Файл недоступен: " + r.error.message);
      window.open(r.data.signedUrl, "_blank", "noopener");
    }));
    $$("[data-act]", d).forEach((b) => b.addEventListener("click", () => act(a.id, b.dataset.act)));
    showFaces(a);
    const ev = await sb.from("application_events").select("*").eq("application_id", a.id).order("at");
    const EV = { submitted: "Заявка подана", status: "Статус", reply: "Ответ заявителя", withdrawn: "Отозвана заявителем" };
    $("#adEvents").innerHTML = ev.error ? `<li>${esc(ev.error.message)}</li>` : ev.data.map((x) => `<li><small>${time(x.at)} · ${esc(x.actor_email || "")}</small>
      <b>${esc(EV[x.kind] || x.kind)}${x.kind === "status" ? ": " + esc(STATUS[x.status] || x.status) : ""}</b>${x.message ? `<p>${esc(x.message)}</p>` : ""}</li>`).join("");
  }

  /* ---------- demo face check: the two face crops side by side ---------- */
  function faceBlock(a) {
    const fc = (a.self_check || {}).face;
    const faces = (a.docs || []).filter(isFace);
    if (!fc && !faces.length) return "";
    const st = { match: "совпадает", no_match: "не похоже", skipped: "пропущена", not_done: "не проходили" }[(fc || {}).status] || "—";
    return `<h3 class="ad-sec">Сверка лица <span class="pt-badge">демо</span></h3>
      <p class="pt-help">Результат: <b>${esc(st)}</b>${fc && fc.similarity != null ? ` · сходство ${Math.round(fc.similarity * 100)}%` : ""}${fc && fc.blink ? " · моргание в камеру ✓" : ""}.
        Фото лица не сохраняются: сверка прошла на устройстве заявителя, сюда пришёл только результат. Его можно подделать, поэтому это подсказка, а не доказательство.</p>
      ${faces.length ? `<div class="ad-faces">${faces.map((x) => `<figure><img alt="" data-face="${esc(x.path)}"><figcaption>${esc(DOC[x.kind])}</figcaption></figure>`).join("")}</div>
      <button type="button" class="pt-link" id="adFaceDel">Удалить фото лица</button> <small class="pt-msg" id="adFaceMsg"></small>` : ""}`;
  }
  const gone = () => Object.assign(document.createElement("span"), { className: "ad-face-gone", textContent: "фото удалено" });
  async function showFaces(a) {
    for (const img of $$("[data-face]")) {
      const r = await sb.storage.from("partner-docs").createSignedUrl(img.dataset.face, 300);
      if (r.error) img.replaceWith(gone()); else img.src = r.data.signedUrl;
    }
    const del = $("#adFaceDel");
    if (del) del.addEventListener("click", async () => { if (confirm("Удалить фото лица этой заявки?")) await deleteFaces(a, $("#adFaceMsg")); });
  }
  // the applicant's consent says the face photos are deleted after the decision
  async function deleteFaces(a, out) {
    const paths = (a.docs || []).filter(isFace).map((x) => x.path);
    if (!paths.length) return true;
    const r = await sb.storage.from("partner-docs").remove(paths);
    const ok = !r.error && (r.data || []).length === paths.length;
    if (out) { out.className = "pt-msg" + (ok ? "" : " bad"); out.textContent = ok ? "Фото лица удалены." : "Не удалось удалить фото лица: в Supabase нет правила на удаление (см. supabase/schema.sql)."; }
    if (ok) $$("[data-face]").forEach((img) => img.replaceWith(gone()));
    return ok;
  }

  async function act(id, status) {
    const out = $("#adActMsg"), comment = $("#adComment").value.trim(), score = $("#adScore").value === "" ? null : +$("#adScore").value;
    if ((status === "needs_info" || status === "rejected") && !comment) { out.className = "pt-msg bad"; out.textContent = "Напишите в комментарии, что дослать или почему отказ — заявитель увидит этот текст."; $("#adComment").focus(); return; }
    if (status === "approved" && !confirm("Одобрить и подключить организацию к платформе? Перед этим сверьте БИН в госреестре.")) return;
    if (status === "rejected" && !confirm("Отклонить заявку?")) return;
    const r = await sb.rpc("review_application", { app_id: id, new_status: status, comment: comment || null, score });
    if (r.error) { out.className = "pt-msg bad"; out.textContent = r.error.message; return; }
    const i = apps.findIndex((x) => x.id === id);
    apps[i] = r.data;
    await open(id);
    if (status === "approved" || status === "rejected") await deleteFaces(r.data, $("#adFaceMsg") || $("#adActMsg"));
  }

  /* ---------- sign in ---------- */
  const show = (id) => ["#adLogin", "#adDenied", "#adApp"].forEach((s) => { $(s).hidden = s !== id; });
  async function onUser(u) {
    me = u;
    if (!u) return show("#adLogin");
    const r = await sb.rpc("is_admin");
    if (r.error || !r.data) {
      $("#adWho").textContent = u.email;
      $("#adSql").textContent = `insert into public.admins (user_id, email)\nselect id, email from auth.users where email = '${u.email.replace(/'/g, "''")}';`;
      return show("#adDenied");
    }
    $("#adMe").textContent = u.email;
    show("#adApp");
    load();
  }
  if (!sb) { $("#adOffline").hidden = false; return; }
  $("#adLoginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = $("#adLoginMsg"), email = $("#adEmail").value.trim().toLowerCase();
    const r = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.href.split("#")[0] } });
    out.className = "pt-msg" + (r.error ? " bad" : "");
    out.textContent = r.error ? "Не удалось отправить письмо: " + r.error.message : `Ссылка для входа отправлена на ${email}.`;
  });
  $$("[data-signout]").forEach((b) => b.addEventListener("click", () => sb.auth.signOut()));
  let lastId = null;
  sb.auth.getSession().then(({ data }) => { const u = data.session ? data.session.user : null; lastId = u && u.id; onUser(u); });
  sb.auth.onAuthStateChange((_e, s) => { const u = s ? s.user : null; if ((u && u.id) !== lastId) { lastId = u && u.id; onUser(u); } });
})();
