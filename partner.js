/* INDEPENDENT — partner application for ТОО / ИП (partner.html).
   Sign-in by e-mail link (Supabase Auth), application stored in Supabase (Postgres),
   documents in a private Storage bucket. The database checks everything again
   (supabase/schema.sql): what the browser checks here is for a quick, friendly answer. */
(function () {
  "use strict";

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const K = window.KZID;
  const CFG = window.IND_SUPABASE || {};
  const sb = CFG.url && CFG.anonKey && window.supabase ? window.supabase.createClient(CFG.url, CFG.anonKey) : null;
  const DRAFT = "ind2.partnerDraft";
  const form = $("#ptForm");
  const openedAt = Date.now();
  let user = null;

  const CATS = [
    ["grocery", "Продукты с доставкой"], ["pharmacy", "Аптека, лекарства"], ["plumber", "Сантехник"], ["electric", "Электрик"],
    ["cleaning", "Уборка"], ["handy", "Мастер на все руки"], ["appliance", "Ремонт техники"], ["medical", "Медицина на дому"],
    ["care", "Сиделка, уход"], ["beauty", "Парикмахер на дом"], ["transport", "Такси, перевозки"], ["other", "Другое"]
  ];
  const STATUS = {
    new: ["Новая", "Ждёт рассмотрения"], review: ["На рассмотрении", "Администрация проверяет реквизиты и документы"],
    needs_info: ["Нужны уточнения", "Ответьте на вопрос администрации ниже"], approved: ["Одобрена", "Добро пожаловать! Заказы начнут приходить вам"],
    rejected: ["Отклонена", "Причина — ниже"], withdrawn: ["Отозвана", "Вы отозвали заявку"]
  };
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const F = (n) => form.elements[n];
  const val = (n) => (F(n) && F(n).value || "").trim();
  const checked = (n) => $$(`[name="${n}"]:checked`, form).map((x) => x.value);
  const form_ = () => (checked("legal_form")[0] || "");

  /* ---------- building the checkbox lists ---------- */
  const cats = $("#ptCats");
  CATS.forEach(([v, t]) => cats.insertAdjacentHTML("beforeend", `<label><input type="checkbox" name="categories" value="${v}" /> <span>${esc(t)}</span></label>`));
  const cities = $("#ptCities");
  const KZ = window.KZ;
  (KZ ? KZ.order.map((id) => [id, KZ.cities[id].name.ru]) : [["almaty", "Алматы"], ["astana", "Астана"], ["shymkent", "Шымкент"]])
    .forEach(([v, t]) => cities.insertAdjacentHTML("beforeend", `<label><input type="checkbox" name="cities" value="${v}" /> <span>${esc(t)}</span></label>`));
  const bank = $("#ptBank");
  K.BANKS.forEach(([n, b]) => bank.insertAdjacentHTML("beforeend", `<option value="${esc(n)}" data-bik="${b}">${esc(n)}</option>`));
  bank.insertAdjacentHTML("beforeend", `<option value="Другой банк">Другой банк</option>`);
  bank.addEventListener("change", () => { const o = bank.selectedOptions[0]; if (o && o.dataset.bik) { F("bik").value = o.dataset.bik; check("bik"); } });

  /* ---------- live checks ---------- */
  const note = (n, text, bad) => { const el = $(`[data-note="${n}"]`); if (el) { el.textContent = text || el.dataset.def || ""; el.classList.toggle("bad", !!bad); el.classList.toggle("ok", !bad && !!text); } };
  $$("[data-note]").forEach((el) => { el.dataset.def = el.textContent; });
  const fmtDate = (d) => d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
  const MONTHS = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"];

  function check(n) {
    const lf = form_();
    if (n === "bin") {
      const v = val("bin").replace(/\D/g, "");
      if (!v) return note("bin", "");
      if (v.length < 12) return note("bin", `Введено ${v.length} из 12 цифр`, true);
      if (!K.idValid(v)) return note("bin", "Контрольная цифра не сходится — проверьте номер", true);
      if (lf === "ip") {
        const i = K.iinInfo(v);
        if (!i) return note("bin", "Это не ИИН физического лица", true);
        F("head_iin").value = v; check("head_iin");
        return note("bin", `ИИН верный · дата рождения ${fmtDate(i.birth)}`);
      }
      const b = K.binInfo(v);
      if (!b) return note("bin", K.iinInfo(v) ? "Это ИИН человека — для ТОО нужен БИН" : "Это не БИН юридического лица", true);
      return note("bin", `БИН верный · ${b.type}, зарегистрировано: ${MONTHS[b.month - 1]} ${b.year}`);
    }
    if (n === "reg_date") {
      const v = val("reg_date"), b = lf === "too" ? K.binInfo(val("bin")) : null;
      if (!v) return note("reg_date", "");
      const d = new Date(v + "T00:00:00Z");
      if (d > new Date()) return note("reg_date", "Дата в будущем", true);
      if (b && (d.getUTCFullYear() !== b.year || d.getUTCMonth() + 1 !== b.month))
        return note("reg_date", `По БИН регистрация — ${MONTHS[b.month - 1]} ${b.year}. Проверьте дату (при перерегистрации отличие допустимо)`, true);
      const yrs = (Date.now() - d) / (365.25 * 864e5);
      return note("reg_date", `На рынке ${yrs < 1 ? "меньше года" : Math.floor(yrs) + " " + plural(Math.floor(yrs), ["год", "года", "лет"])}`);
    }
    if (n === "head_iin") {
      const v = val("head_iin");
      if (!v) return note("head_iin", "");
      const i = K.iinInfo(v);
      return i ? note("head_iin", `ИИН верный · ${i.age} ${plural(i.age, ["год", "года", "лет"])}`) : note("head_iin", "ИИН неверный: проверьте 12 цифр", true);
    }
    if (n === "contact_phone") {
      const v = val("contact_phone");
      if (!v) return note("contact_phone", "");
      return K.phone(v) ? note("contact_phone", "Номер верный") : note("contact_phone", "Мобильный номер Казахстана: +7 7__ ___ __ __", true);
    }
    if (n === "bik") {
      const v = val("bik").toUpperCase();
      if (!v) return note("bik", "");
      return K.bikValid(v) ? note("bik", "БИК в формате банка Казахстана") : note("bik", "БИК — 8 символов, например HSBKKZKX", true);
    }
    if (n === "iban") {
      const v = K.ibanClean(val("iban"));
      if (!v) return note("iban", "");
      if (!/^KZ/.test(v)) return note("iban", "Счёт в банке Казахстана начинается с KZ", true);
      if (v.length !== 20) return note("iban", `IBAN Казахстана — 20 символов, сейчас ${v.length}`, true);
      return K.ibanValid(v) ? note("iban", "IBAN верный (контрольная сумма сходится)") : note("iban", "Контрольная сумма IBAN не сходится — проверьте счёт", true);
    }
    if (n === "oked") {
      const v = val("oked");
      if (!v) return note("oked", "");
      return K.oked(v) ? note("oked", "") : note("oked", "Код ОКЭД — 5 цифр, например 43.22.0", true);
    }
  }
  const plural = (n, f) => { const a = n % 10, b = n % 100; return f[a === 1 && b !== 11 ? 0 : a >= 2 && a <= 4 && (b < 12 || b > 14) ? 1 : 2]; };
  ["bin", "reg_date", "head_iin", "contact_phone", "bik", "iban", "oked"].forEach((n) => F(n).addEventListener("input", () => { check(n); if (n === "bin") check("reg_date"); }));
  F("oked").addEventListener("blur", () => { const o = K.oked(val("oked")); if (o) F("oked").value = o; });
  F("iban").addEventListener("blur", () => { F("iban").value = K.ibanClean(val("iban")).replace(/(.{4})/g, "$1 ").trim(); });
  F("bik").addEventListener("blur", () => { F("bik").value = val("bik").toUpperCase(); });

  // ИП / ТОО switch the labels, the Кбе and who the head is
  function applyForm() {
    const lf = form_();
    document.body.dataset.form = lf;
    $$("[data-ip]").forEach((el) => { if (lf) el.textContent = el.dataset[lf]; });
    $$("[data-only]").forEach((el) => { el.hidden = !!lf && el.dataset.only !== lf; });
    F("kbe").value = lf === "ip" ? "19" : lf === "too" ? "17" : "";
    F("head_iin").readOnly = lf === "ip";
    check("bin"); check("reg_date");
  }
  $$('[name="legal_form"]').forEach((r) => r.addEventListener("change", applyForm));

  // licence fields matter for pharmacy and medicine
  function applyLicence() {
    const need = checked("categories").some((c) => c === "pharmacy" || c === "medical");
    $$("[data-licence]").forEach((el) => el.classList.toggle("pt-need", need));
  }
  cats.addEventListener("change", applyLicence);

  $$('[name="q_exp"]').forEach((r) => r.addEventListener("change", () => { $("#ptExpText").hidden = checked("q_exp")[0] !== "yes"; }));

  // character counters for the open questions
  $$("textarea[data-min]").forEach((t) => {
    const c = $(`[data-count="${t.name}"]`);
    const upd = () => { const n = t.value.trim().length, m = +t.dataset.min; c.textContent = n >= m ? `${n} симв. ✓` : `${n} / минимум ${m} символов`; c.classList.toggle("ok", n >= m); };
    t.addEventListener("input", upd); upd();
  });

  /* ---------- draft in this browser (no files) ---------- */
  function saveDraft() {
    const d = {};
    Array.from(form.elements).forEach((el) => {
      if (!el.name || el.type === "file" || el.name === "company_site") return;
      if (el.type === "checkbox" || el.type === "radio") { if (el.checked) (d[el.name] = d[el.name] || []).push(el.value === "on" ? true : el.value); }
      else d[el.name] = el.value;
    });
    try { localStorage.setItem(DRAFT, JSON.stringify(d)); } catch (e) { /* private mode */ }
  }
  function loadDraft() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem(DRAFT) || "null"); } catch (e) { d = null; }
    if (!d) return;
    Array.from(form.elements).forEach((el) => {
      if (!el.name || el.type === "file" || !(el.name in d)) return;
      if (el.type === "checkbox" || el.type === "radio") el.checked = d[el.name].includes(el.value === "on" ? true : el.value);
      else el.value = d[el.name];
    });
  }
  loadDraft();
  applyForm(); applyLicence();
  $("#ptExpText").hidden = checked("q_exp")[0] !== "yes";
  ["bin", "reg_date", "head_iin", "contact_phone", "bik", "iban", "oked"].forEach(check);
  $$("textarea[data-min]").forEach((t) => t.dispatchEvent(new Event("input")));
  let draftT = null;
  form.addEventListener("input", () => { clearTimeout(draftT); draftT = setTimeout(saveDraft, 400); });
  form.addEventListener("change", saveDraft);

  /* ---------- full check before sending ---------- */
  function collect() {
    const errs = [];
    const need = (ok, msg, el) => { if (!ok) errs.push([msg, el]); };
    const lf = form_();
    need(!!lf, "Выберите ТОО или ИП", $('[name="legal_form"]'));
    const bin = val("bin").replace(/\D/g, "");
    need(lf === "ip" ? !!K.iinInfo(bin) : !!K.binInfo(bin), lf === "ip" ? "ИИН предпринимателя неверный" : "БИН неверный", F("bin"));
    need(val("name").length >= 3, "Укажите наименование", F("name"));
    need(!!val("reg_date") && new Date(val("reg_date")) <= new Date(), "Укажите дату регистрации", F("reg_date"));
    need(!!K.oked(val("oked")), "Укажите основной ОКЭД (5 цифр)", F("oked"));
    need(!!val("tax_regime"), "Выберите режим налогообложения", F("tax_regime"));
    need(val("legal_address").length >= 8, "Укажите юридический адрес полностью", F("legal_address"));
    need(val("head_name").split(/\s+/).length >= 2, "Укажите ФИО руководителя полностью", F("head_name"));
    need(!!K.iinInfo(val("head_iin")), "ИИН руководителя неверный", F("head_iin"));
    need(lf !== "ip" || val("head_iin") === bin, "У ИП ИИН руководителя совпадает с ИИН предпринимателя", F("head_iin"));
    need(val("contact_name").length >= 2, "Укажите контактное лицо", F("contact_name"));
    need(!!K.phone(val("contact_phone")), "Телефон неверный", F("contact_phone"));
    need(!!val("bank_name"), "Выберите банк", F("bank_name"));
    need(K.bikValid(val("bik")), "БИК неверный", F("bik"));
    need(K.ibanValid(val("iban")), "IBAN неверный", F("iban"));
    const catsV = checked("categories"), citiesV = checked("cities"), langs = checked("languages");
    need(catsV.length > 0, "Отметьте, что вы предлагаете", cats);
    need(citiesV.length > 0, "Отметьте города работы", cities);
    need(langs.length > 0, "Отметьте языки обслуживания", $("#ptLangs"));
    need(!!val("hours"), "Укажите часы работы", F("hours"));
    need(+val("staff_count") >= 1, "Укажите число сотрудников", F("staff_count"));
    need(+val("capacity") >= 1, "Укажите, сколько заказов в день примете", F("capacity"));
    need(val("prices").length >= 10, "Опишите цены", F("prices"));
    const licNeed = catsV.some((c) => c === "pharmacy" || c === "medical");
    need(!licNeed || val("license_number").length >= 5, "Для аптек и медицины нужен номер лицензии", F("license_number"));
    $$("textarea[data-min]").forEach((t) => need(t.value.trim().length >= +t.dataset.min, `Ответ «${t.closest("label").querySelector("span").textContent.slice(0, 60)}…» слишком короткий`, t));
    need(!!checked("q_exp")[0], "Ответьте про опыт с пожилыми людьми", $('[name="q_exp"]'));
    need(!!val("q_response"), "Укажите время отклика на заказ", F("q_response"));
    const files = (n) => Array.from(F(n).files || []);
    const bad = [].concat(files("doc_reg"), files("doc_id"), files("doc_licence"), files("doc_extra")).find((f) => f.size > 10 * 1024 * 1024 || !/\.(pdf|jpe?g|png)$/i.test(f.name));
    need(!bad, bad ? `Файл «${bad.name}»: только PDF/JPG/PNG до 10 МБ` : "", F("doc_reg"));
    need(files("doc_reg").length === 1, "Приложите документ о регистрации", F("doc_reg"));
    need(files("doc_id").length === 1, "Приложите удостоверение руководителя", F("doc_id"));
    need(!licNeed || files("doc_licence").length === 1, "Приложите лицензию", F("doc_licence"));
    need(files("doc_extra").length <= 5, "Дополнительных файлов — не больше 5", F("doc_extra"));
    need(F("consent_pd").checked && F("consent_true").checked && F("consent_rules").checked, "Отметьте все согласия", F("consent_pd"));

    // demo face check (facecheck.js): only the result goes into the application, the face photos stay on the device
    const face = window.PartnerFace ? window.PartnerFace.result() : { check: { status: "not_done" }, files: [] };
    const b = lf === "too" ? K.binInfo(bin) : null, rd = val("reg_date") ? new Date(val("reg_date") + "T00:00:00Z") : null;
    const row = {
      legal_form: lf, bin, name: val("name"), reg_date: val("reg_date"), oked: K.oked(val("oked")), extra_oked: val("extra_oked") || null,
      tax_regime: val("tax_regime"), vat_payer: F("vat_payer").checked, legal_address: val("legal_address"), actual_address: val("actual_address") || null,
      head_name: val("head_name"), head_position: lf === "too" ? val("head_position") || null : "Индивидуальный предприниматель", head_iin: val("head_iin"),
      bank_name: val("bank_name"), bik: val("bik").toUpperCase(), iban: K.ibanClean(val("iban")), kbe: lf === "ip" ? "19" : "17",
      contact_name: val("contact_name"), contact_position: val("contact_position") || null, contact_phone: K.phone(val("contact_phone")), website: val("website") || null,
      categories: catsV, cities: citiesV, districts: val("districts") || null, hours: val("hours"), languages: langs, staff_count: +val("staff_count"),
      years_on_market: rd ? Math.max(0, Math.round((Date.now() - rd) / (365.25 * 864e5) * 10) / 10) : null,
      prices: val("prices"), license_number: val("license_number") || null, license_valid_to: val("license_valid_to") || null,
      answers: {
        why: val("q_why"), value: val("q_value"), elderly_experience: checked("q_exp")[0] || null, elderly_experience_text: val("q_exp_text") || null,
        safety: val("q_safety"), response_time: val("q_response"), care: checked("q_care"), discount: val("q_discount") || null,
        complaints: val("q_complaints"), reviews: val("q_reviews") || null, capacity_per_day: +val("capacity")
      },
      self_check: {
        id_checksum: true, iban_checksum: true,
        reg_date_matches_bin: b && rd ? rd.getUTCFullYear() === b.year && rd.getUTCMonth() + 1 === b.month : null,
        head_age: (K.iinInfo(val("head_iin")) || {}).age || null, seconds_on_form: Math.round((Date.now() - openedAt) / 1000),
        face: face.check
      },
      consent_pd: F("consent_pd").checked, consent_true: F("consent_true").checked, consent_rules: F("consent_rules").checked
    };
    return { errs, row, files: { reg: files("doc_reg"), id: files("doc_id"), licence: files("doc_licence"), extra: files("doc_extra") } };
  }

  // photos of documents are made smaller on the phone before upload (a camera shot is 3–10 MB,
  // 2000 px JPEG is ~0.3–0.6 MB and still easy to read); PDFs and small files are sent as they are
  function shrink(f) {
    if (!/^image\/(jpeg|png)$/.test(f.type) || f.size < 600 * 1024) return Promise.resolve(f);
    return new Promise((resolve) => {
      const url = URL.createObjectURL(f), img = new Image();
      img.onload = () => {
        const k = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
        const c = document.createElement("canvas");
        c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
        const g = c.getContext("2d");
        g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);   // transparent PNG → white, not black
        g.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob((b) => resolve(b && b.size < f.size ? new File([b], f.name.replace(/\.(png|jpe?g)$/i, "") + ".jpg", { type: "image/jpeg" }) : f), "image/jpeg", 0.85);
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(f); };
      img.src = url;
    });
  }

  // database errors in plain words
  function dbError(e) {
    const m = String((e && (e.message || e.details)) || e || "");
    if (/one_active|duplicate key/.test(m)) return "По этому БИН / ИИН уже есть активная заявка или подключённый партнёр.";
    if (/bin_matches_form/.test(m)) return "БИН / ИИН не прошёл проверку на сервере.";
    if (/head_iin/.test(m)) return "ИИН руководителя не прошёл проверку на сервере.";
    if (/iban/.test(m)) return "IBAN не прошёл проверку на сервере.";
    if (/licence_when_needed/.test(m)) return "Для аптек и медицины нужен номер лицензии.";
    if (/row-level security|my_recent/.test(m)) return "Слишком много заявок за сутки с этого e-mail. Попробуйте завтра.";
    if (/JWT|sign in|e-mail required/.test(m)) return "Сначала войдите по ссылке из письма.";
    if (/mime|size/i.test(m)) return "Файл не принят: только PDF/JPG/PNG до 10 МБ.";
    return "Сервер не принял заявку: " + m.slice(0, 200);
  }
  const msg = (el, text, bad) => { el.textContent = text || ""; el.classList.toggle("bad", !!bad); };

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = $("#ptSendMsg");
    if (val("company_site")) return msg(out, "Заявка не отправлена.", true);           // bot
    const { errs, row, files } = collect();
    const sum = $("#ptSummary");
    sum.innerHTML = "";
    if (errs.length) {
      sum.innerHTML = `<b>Исправьте, пожалуйста (${errs.length}):</b><ul>${errs.map(([m]) => `<li>${esc(m)}</li>`).join("")}</ul>`;
      const el = errs[0][1];
      if (el && el.scrollIntoView) { el.scrollIntoView({ block: "center", behavior: "smooth" }); if (el.focus) setTimeout(() => el.focus({ preventScroll: true }), 400); }
      return msg(out, "");
    }
    if ((Date.now() - openedAt) / 1000 < 60) return msg(out, "Проверьте сведения ещё раз перед отправкой.", true);
    if (!sb) return msg(out, "Приём заявок ещё не подключён к серверу. Черновик сохранён в этом браузере.", true);
    if (!user) { $("#ptAuth").scrollIntoView({ behavior: "smooth" }); $("#ptEmail").focus(); return msg(out, "Войдите по ссылке из письма — так мы подтвердим ваш e-mail. Черновик сохранён.", true); }

    const btnSend = $("#ptSend");
    btnSend.disabled = true;
    try {
      msg(out, "Загружаю документы…");
      const appKey = crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
      const docs = [];
      const up = async (kind, f0, i) => {
        const f = await shrink(f0);
        const safe = f.name.toLowerCase().replace(/[^a-z0-9.]+/g, "-").slice(-60);
        const path = `${user.id}/${appKey}/${kind}${i != null ? "-" + (i + 1) : ""}-${safe}`;
        const r = await sb.storage.from("partner-docs").upload(path, f, { contentType: f.type || undefined, upsert: false });
        if (r.error) throw r.error;
        docs.push({ kind, path, name: f.name, size: f.size, type: f.type });
      };
      for (const f of files.reg) await up("reg", f);
      for (const f of files.id) await up("id", f);
      for (const f of files.licence) await up("licence", f);
      for (let i = 0; i < files.extra.length; i++) await up("extra", files.extra[i], i);
      msg(out, "Отправляю заявку…");
      row.docs = docs;
      row.applicant_email = user.email;
      const r = await sb.from("partner_applications").insert(row).select("id, status").single();
      if (r.error) throw r.error;
      try { localStorage.removeItem(DRAFT); } catch (err) { /* ignore */ }
      form.hidden = true;
      $("#ptDone").hidden = false;
      $("#ptDoneId").textContent = r.data.id.slice(0, 8).toUpperCase();
      $("#ptDoneEmail").textContent = user.email;
      msg(out, "");
      $("#ptDone").scrollIntoView({ behavior: "smooth" });
      loadMine();
    } catch (err) {
      msg(out, dbError(err), true);
    } finally {
      btnSend.disabled = false;
    }
  });

  /* ---------- account ---------- */
  if (!sb) $("#ptOffline").hidden = false;
  $("#ptLoginForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const out = $("#ptLoginMsg");
    if (!sb) return msg(out, "Приём заявок ещё не подключён к серверу.", true);
    saveDraft();
    const email = $("#ptEmail").value.trim().toLowerCase();
    msg(out, "Отправляю письмо…");
    const r = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: location.href.split("#")[0], shouldCreateUser: true } });
    if (r.error) return msg(out, /rate|security purposes/i.test(r.error.message) ? "Письмо уже отправлено. Подождите минуту и попробуйте снова." : "Не удалось отправить письмо: " + r.error.message, true);
    msg(out, `Письмо отправлено на ${email}. Откройте ссылку из письма в этом же браузере — черновик заявки сохранится.`);
  });
  $("#ptSignOut").addEventListener("click", async () => { if (sb) await sb.auth.signOut(); });

  function showUser(u) {
    user = u;
    $("#ptSignedOut").hidden = !!u;
    $("#ptSignedIn").hidden = !u;
    if (u) { $("#ptWho").textContent = u.email; loadMine(); }
  }

  async function loadMine() {
    const box = $("#ptMine");
    if (!sb || !user) return;
    const r = await sb.from("partner_applications").select("id, created_at, name, bin, status, admin_comment, reviewed_at").order("created_at", { ascending: false });
    if (r.error) { box.innerHTML = `<p class="pt-msg bad">${esc(dbError(r.error))}</p>`; return; }
    if (!r.data.length) { box.innerHTML = `<p class="pt-help">Заявок пока нет. Заполните форму ниже.</p>`; return; }
    box.innerHTML = r.data.map((a) => {
      const st = STATUS[a.status] || [a.status, ""];
      return `<article class="pt-app st-${a.status}" data-id="${a.id}">
        <div class="pt-app-head"><b>${esc(a.name)}</b><span class="pt-badge">${esc(st[0])}</span></div>
        <small>№ ${esc(a.id.slice(0, 8).toUpperCase())} · БИН/ИИН ${esc(a.bin)} · подана ${new Date(a.created_at).toLocaleDateString("ru-RU")}</small>
        <p>${esc(st[1])}</p>
        ${a.admin_comment ? `<blockquote>${esc(a.admin_comment)}</blockquote>` : ""}
        ${a.status === "needs_info" ? `<form class="pt-reply"><label class="pt-field"><span>Ваш ответ администрации</span><textarea rows="3" required maxlength="3000"></textarea></label>
          <label class="pt-doc"><span>Файлы (если просили)</span><input type="file" accept=".pdf,.jpg,.jpeg,.png" multiple /></label>
          <button class="pt-btn" type="submit">Отправить ответ</button><p class="pt-msg" role="status"></p></form>` : ""}
        ${["new", "review", "needs_info"].includes(a.status) ? `<button type="button" class="pt-link" data-withdraw>Отозвать заявку</button>` : ""}
      </article>`;
    }).join("");
    $$(".pt-reply", box).forEach((f) => f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const id = f.closest("[data-id]").dataset.id, out = $(".pt-msg", f);
      const text = $("textarea", f).value.trim();
      const fl = Array.from($('input[type="file"]', f).files || []);
      try {
        const docs = [];
        for (const file0 of fl) {
          if (file0.size > 10 * 1024 * 1024) throw new Error("size");
          const file = await shrink(file0);
          const path = `${user.id}/${id}/reply-${Date.now()}-${file.name.toLowerCase().replace(/[^a-z0-9.]+/g, "-").slice(-60)}`;
          const u = await sb.storage.from("partner-docs").upload(path, file, { contentType: file.type || undefined });
          if (u.error) throw u.error;
          docs.push({ kind: "reply", path, name: file.name, size: file.size, type: file.type });
        }
        const r2 = await sb.rpc("reply_to_review", { app_id: id, message: text, new_docs: docs });
        if (r2.error) throw r2.error;
        loadMine();
      } catch (err) { msg(out, dbError(err), true); }
    }));
    $$("[data-withdraw]", box).forEach((b) => b.addEventListener("click", async () => {
      if (!confirm("Отозвать заявку? Подать новую можно будет сразу.")) return;
      const r2 = await sb.rpc("withdraw_application", { app_id: b.closest("[data-id]").dataset.id });
      if (r2.error) alert(dbError(r2.error)); else loadMine();
    }));
  }

  if (sb) {
    sb.auth.getSession().then(({ data }) => showUser(data.session ? data.session.user : null));
    sb.auth.onAuthStateChange((_ev, session) => showUser(session ? session.user : null));
  }
})();
