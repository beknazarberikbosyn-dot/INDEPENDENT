// Supabase Edge Function «transcribe»: a recorded phrase → text, through ElevenLabs Scribe.
//
// The site records the phrase on the phone and posts the audio here. This function adds the
// ElevenLabs key (a Supabase secret, never in the site), asks Scribe for the text and returns
// { text, lang }. Scribe detects the language itself, so Russian, Kazakh and a mix of both work
// on every phone, iPhone included.
//
// Protection of the budget:
//   - only the site's own pages may call it (Origin check);
//   - at most 30 s / 3 MB of audio per request;
//   - limits per visitor and per day (table stt_usage, supabase/stt.sql), plus a short per-minute limit.
//
// Secrets (Supabase → Edge Functions → Secrets):
//   ELEVENLABS_API_KEY  required
//   STT_MODEL           optional, default scribe_v2
//   STT_PER_IP_DAY      optional, default 300 requests a day from one visitor
//   STT_PER_DAY         optional, default 3000 requests a day in total
//   STT_ORIGINS         optional, comma-separated list of allowed sites

// .trim(): a key pasted into Supabase often brings a line break along, and a header cannot hold one
const KEY = (Deno.env.get("ELEVENLABS_API_KEY") ?? "").trim();
const MODEL = (Deno.env.get("STT_MODEL") ?? "scribe_v2").trim();
const PER_IP_DAY = Number(Deno.env.get("STT_PER_IP_DAY") ?? 300);
const PER_DAY = Number(Deno.env.get("STT_PER_DAY") ?? 3000);
const PER_IP_MINUTE = 15;
const MAX_BYTES = 3_000_000;
const ORIGINS = (Deno.env.get("STT_ORIGINS") ?? "https://beknazarberikbosyn-dot.github.io")
  .split(",").map((s) => s.trim()).filter(Boolean);
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

// Words the assistant must hear right: Kazakh commands, places and the cities.
// Keep it under 100 terms: above that ElevenLabs bills at least 20 s per request.
const KEYTERMS = [
  "такси", "көлік", "шақыр", "шақыршы", "апар", "жеткіз", "үйге", "мені",
  "емхана", "емханаға", "аурухана", "дәріхана", "дәрігер", "тіс дәрігері", "дүкен", "базар",
  "вокзал", "мешіт", "банк", "шаштараз", "сауда орталығы", "аялдама", "автобус", "бағыт",
  "қалай барамын", "жол көрсет", "азық-түлік", "нан", "сүт", "жұмыртқа", "шай", "картоп",
  "күріш", "алма", "айран", "ет", "тамақ", "әдеттегідей", "сатып әкел", "керек",
  "шебер", "сантехник", "электрик", "тазалау", "кран", "ағып тұр", "жарық", "жанбай тұр",
  "бұзылды", "жөндеу", "көмек", "жедел жәрдем", "құтқарыңдар", "басым айналып тұр", "жүрегім",
  "құлап қалдым", "ауырып тұр", "қоңырау шал", "хабарлас", "қызым", "ұлым", "немерем",
  "иә", "жоқ", "жарайды", "рахмет", "тоқтат", "деректерім", "туыс",
  "Алматы", "Астана", "Шымкент", "Қарағанды", "Ақтөбе", "Атырау", "Павлодар", "Өскемен",
  "Қостанай", "Орал",
].slice(0, 95);

const minute = new Map<string, { t: number; n: number }>();

function cors(origin: string) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}
const json = (body: unknown, status: number, origin: string) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(origin), "Content-Type": "application/json" } });

async function sha256(s: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Daily limits in the database. If the table is missing or the database is down, the request
// still goes through (the per-minute limit and the ElevenLabs key limit remain).
async function takeDaily(ip: string): Promise<boolean> {
  const url = Deno.env.get("SUPABASE_URL"), sk = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !sk) return true;
  try {
    const headers: Record<string, string> = { apikey: sk, "Content-Type": "application/json" };
    if (sk.startsWith("ey")) headers.Authorization = `Bearer ${sk}`;
    const r = await fetch(`${url}/rest/v1/rpc/stt_take`, {
      method: "POST", headers,
      // the address itself is not stored, only a hash of it
      body: JSON.stringify({ p_ip: await sha256("ind2-stt|" + ip), p_ip_limit: PER_IP_DAY, p_day_limit: PER_DAY }),
    });
    if (!r.ok) { console.warn("stt_take", r.status, await r.text()); return true; }
    return (await r.json()) === true;
  } catch (e) {
    console.warn("stt_take", e);
    return true;
  }
}

function takeMinute(ip: string): boolean {
  const now = Date.now(), m = minute.get(ip);
  if (!m || now - m.t > 60_000) { minute.set(ip, { t: now, n: 1 }); return true; }
  return ++m.n <= PER_IP_MINUTE;
}

async function scribe(audio: Blob, name: string, extras: boolean) {
  const fd = new FormData();
  fd.append("model_id", MODEL);
  fd.append("file", audio, name);
  if (extras) {
    fd.append("no_verbatim", "true");               // drop «ээ», «мм», false starts
    KEYTERMS.forEach((k) => fd.append("keyterms", k));
  }
  return await fetch("https://api.elevenlabs.io/v1/speech-to-text", {
    method: "POST", headers: { "xi-api-key": KEY }, body: fd,
  });
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin") ?? "";
  const allowed = ORIGINS.includes(origin) || LOCAL.test(origin);
  if (!allowed) return new Response("Forbidden", { status: 403 });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
  if (req.method !== "POST") return json({ error: "method" }, 405, origin);
  if (!KEY) return json({ error: "not_configured" }, 503, origin);

  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  if (!takeMinute(ip)) return json({ error: "limit" }, 429, origin);

  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_BYTES) return json({ error: "too_large" }, 413, origin);
  const buf = await req.arrayBuffer();
  if (buf.byteLength > MAX_BYTES) return json({ error: "too_large" }, 413, origin);
  if (buf.byteLength < 800) return json({ text: "", lang: "" }, 200, origin);   // silence / a click

  if (!(await takeDaily(ip))) return json({ error: "limit" }, 429, origin);

  const type = (req.headers.get("content-type") ?? "audio/webm").split(";")[0].trim();
  const ext = type.includes("mp4") || type.includes("aac") ? "m4a" : type.includes("ogg") ? "ogg" : type.includes("wav") ? "wav" : "webm";
  const audio = new Blob([buf], { type });

  try {
    let r = await scribe(audio, "speech." + ext, true);
    // a field the model does not accept: try again with the bare request
    if (r.status === 400 || r.status === 422) {
      console.warn("scribe rejected extras", r.status, await r.text());
      r = await scribe(audio, "speech." + ext, false);
    }
    if (!r.ok) {
      console.error("scribe", r.status, await r.text());
      return json({ error: r.status === 429 ? "limit" : "stt_failed" }, r.status === 429 ? 429 : 502, origin);
    }
    const j = await r.json();
    return json({ text: String(j.text ?? "").trim(), lang: String(j.language_code ?? "") }, 200, origin);
  } catch (e) {
    console.error("scribe", e);
    return json({ error: "stt_failed" }, 502, origin);
  }
});
