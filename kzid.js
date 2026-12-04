/* INDEPENDENT — Kazakhstan business identifiers (window.KZID).
   The same rules are enforced again by the database (supabase/schema.sql), so a form that
   was tampered with in the browser still cannot store a fake БИН / ИИН / IBAN. */
(function () {
  "use strict";

  // БИН / ИИН check digit: weights 1..11, then 3..11,1,2; remainder 10 twice = invalid
  function idValid(v) {
    v = String(v || "");
    if (!/^\d{12}$/.test(v)) return false;
    const d = v.split("").map(Number);
    let s = 0;
    for (let i = 0; i < 11; i++) s += (i + 1) * d[i];
    let c = s % 11;
    if (c === 10) {
      const w = [3, 4, 5, 6, 7, 8, 9, 10, 11, 1, 2];
      s = 0;
      for (let i = 0; i < 11; i++) s += w[i] * d[i];
      c = s % 11;
      if (c === 10) return false;
    }
    return c === d[11];
  }

  // ИИН of a person: birth date YYMMDD + century/sex digit 1..6
  function iinInfo(v) {
    if (!idValid(v)) return null;
    const c = +v[6];
    if (c < 1 || c > 6) return null;
    const y = (c <= 2 ? 1800 : c <= 4 ? 1900 : 2000) + +v.slice(0, 2);
    const m = +v.slice(2, 4), d = +v.slice(4, 6);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    const age = (Date.now() - dt.getTime()) / (365.25 * 864e5);
    if (age < 16 || age > 110) return null;
    return { birth: dt, age: Math.floor(age), male: c % 2 === 1 };
  }

  // БИН of a legal entity: YYMM of registration + type 4 (resident) / 5 (non-resident) / 6 (joint ИП)
  function binInfo(v) {
    if (!idValid(v)) return null;
    const m = +v.slice(2, 4), t = v[4];
    if (m < 1 || m > 12 || !"456".includes(t)) return null;
    const yy = +v.slice(0, 2);
    const y = yy + (yy > (new Date().getFullYear() % 100) ? 1900 : 2000);
    return { year: y, month: m, resident: t === "4", type: { 4: "юр. лицо (резидент)", 5: "юр. лицо (нерезидент)", 6: "совместное ИП" }[t] };
  }

  // IBAN KZ: «KZ» + 2 check digits + 16 chars, ISO 13616 mod 97 = 1
  function ibanClean(v) { return String(v || "").toUpperCase().replace(/[\s-]/g, ""); }
  function ibanValid(v) {
    v = ibanClean(v);
    if (!/^KZ\d{2}[0-9A-Z]{16}$/.test(v)) return false;
    const r = v.slice(4) + v.slice(0, 4);
    let m = 0;
    for (const ch of r) {
      const n = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
      m = Number(String(m) + n) % 97;
    }
    return m === 1;
  }

  const bikValid = (v) => /^[A-Z]{4}KZ[A-Z0-9]{2}$/.test(String(v || "").toUpperCase().trim());

  // +7 7xx xxx xx xx → +77xxxxxxxxx (mobile numbers of Kazakhstan)
  function phone(v) {
    let d = String(v || "").replace(/\D/g, "");
    if (d.length === 11 && d[0] === "8") d = "7" + d.slice(1);
    if (d.length === 10 && d[0] === "7") d = "7" + d;
    return /^77\d{9}$/.test(d) ? "+" + d : null;
  }

  // ОКЭД: «43.22.0» (also typed as 43220)
  function oked(v) {
    const d = String(v || "").replace(/\D/g, "");
    if (d.length === 5) return d.slice(0, 2) + "." + d.slice(2, 4) + "." + d[4];
    if (d.length === 4) return d.slice(0, 2) + "." + d.slice(2, 4);
    return null;
  }

  // Banks of Kazakhstan: БИК (SWIFT) — chosen from the list, the form fills the БИК
  const BANKS = [
    ["Halyk Bank", "HSBKKZKX"], ["Kaspi Bank", "CASPKZKA"], ["Freedom Bank", "KSNVKZKA"], ["Jusan Bank", "TSESKZKA"],
    ["ForteBank", "IRTYKZKA"], ["Банк ЦентрКредит", "KCJBKZKX"], ["Bereke Bank", "BRKEKZKA"], ["Евразийский банк", "EURIKZKA"],
    ["Отбасы банк", "HCSKKZKA"], ["Home Credit Bank", "INLMKZKA"], ["Нурбанк", "NURSKZKX"], ["Bank RBK", "KINCKZKA"],
    ["Шинхан Банк", "SHBKKZKA"], ["Altyn Bank", "ATYNKZKA"], ["КЗИ Банк", "KZIBKZKA"], ["Ситибанк Казахстан", "CITIKZKA"]
  ];

  window.KZID = { idValid, iinInfo, binInfo, ibanClean, ibanValid, bikValid, phone, oked, BANKS };
})();
