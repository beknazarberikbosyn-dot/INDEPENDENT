# Partner applications (ТОО / ИП): server setup

The pages `partner.html` (application) and `admin.html` (review) keep data in **Supabase**:
Postgres, e-mail sign-in, and a private file storage. The free plan is enough.

The site stays static on GitHub Pages. Every rule is checked in the database itself, so a
changed form in the browser cannot store bad data:

- БИН / ИИН check digit, birth date in the ИИН, registration month in the БИН.
- IBAN KZ checksum, БИК format, Кбе 17 for ТОО and 19 for ИП.
- For an ИП, the head's ИИН must equal the ИИН of the business.
- One active application per БИН. At most 3 applications a day per e-mail.
- The applicant must confirm the e-mail (sign-in by a link).
- Only an administrator can change the status. Each change is logged.
- Documents are in a private bucket. Only the applicant and the administrators can open them.

## Setup (about 10 minutes)

1. Create a project at <https://supabase.com> → **New project**. Region: Frankfurt (eu-central-1) is the closest.
2. Open **SQL Editor** → **New query**. Paste all of [`schema.sql`](schema.sql) and click **Run**.
   You can run it again later: it is safe to repeat.
3. Open **Authentication → URL Configuration**.
   - **Site URL**: `https://beknazarberikbosyn-dot.github.io/INDEPENDENT/`
   - **Redirect URLs**: add `https://beknazarberikbosyn-dot.github.io/INDEPENDENT/partner.html` and
     `https://beknazarberikbosyn-dot.github.io/INDEPENDENT/admin.html`.
     For local tests, also add `http://localhost:8000/*`.
4. Open **Authentication → Providers → Email**. Keep it enabled. "Confirm email" stays on.
5. Open **Project Settings → API**. Copy **Project URL** and the **anon public** key into
   [`../supabase-config.js`](../supabase-config.js).
   The anon key is public by design: the database rules decide what it can do.
   **Never put the `service_role` key in the site.** It ignores every rule.
6. Commit and push. Open `admin.html` on the site and sign in with your e-mail.
   The page says that you are not an administrator and shows the SQL. Run it in the **SQL Editor**:

   ```sql
   insert into public.admins (user_id, email)
   select id, email from auth.users where email = 'you@example.com';
   ```

   Reload `admin.html`. The list of applications opens.

## How the review works

1. The organisation signs in by e-mail and fills the form. It attaches the registration
   certificate (ТОО) or the notification coupon (ИП), the head's ID, and a licence if needed.
2. In `admin.html` the application gets an automatic score (0–100) and a list of checks.
   The score counts identifiers, documents, the match of the ОКЭД to the services, years on the market, and the questionnaire.
3. The administrator checks the БИН by hand in the state registers (links are on the page):
   - kgd.gov.kz, taxpayer search;
   - stat.gov.kz;
   - egov.kz, the registration certificate;
   - elicense.kz, for pharmacies and medical services.
   These sites have no open API.
4. The decision can be:
   - **Взять в работу**: take the application into review.
   - **Запросить уточнения**: the applicant sees the comment, answers and can attach files.
   - **Одобрить**.
   - **Отклонить**: needs a comment.
5. Approved partners are returned by `select * from approved_partners('almaty')`.
   This list can later be used by the assistant to send orders to partners.

## Face check (demo): deleting the face photos

Since 8 Dec 2026 the demo face check (`facecheck.js`) sends **no photos**: only the result goes into
`self_check.face`, so nothing has to be deleted and this rule is optional. It is kept for applications sent
before that, whose two small face photos `admin.html` deletes after «Одобрить» / «Отклонить» or with «Удалить фото лица»
(already in `schema.sql`; to add it to an existing project, run only this in **SQL Editor**):

```sql
drop policy if exists "partner docs: admin deletes face photos" on storage.objects;
create policy "partner docs: admin deletes face photos" on storage.objects for delete to authenticated
  using (bucket_id = 'partner-docs' and public.is_admin() and storage.filename(name) like 'face\_%');
```

## Limits of the free plan

- Supabase sends only a few e-mails per hour with its own mail server.
  For real use, connect your own SMTP in **Authentication → SMTP Settings** (for example, Resend, Brevo or Mailgun).
- 500 MB database, 1 GB files. A project with no activity for a week is paused; open the dashboard to resume it.

# Speech recognition (ElevenLabs Scribe)

The assistant's microphone can send the recorded phrase to the function
[`functions/transcribe`](functions/transcribe/index.ts). The function adds the ElevenLabs key
and returns the text. Scribe detects Russian and Kazakh itself, so Kazakh works on every phone,
iPhone included. Without this setup, or when the server fails, the site uses the browser recognizer as before.

**The ElevenLabs key is never in the site.** It is a Supabase secret that only the function can read.

## Setup (about 10 minutes, no programs to install)

1. Steps 1 and 5 above: a Supabase project, and its URL and anon key in [`../supabase-config.js`](../supabase-config.js).
2. **SQL Editor → New query.** Paste all of [`stt.sql`](stt.sql) and click **Run**. These are the daily limits.
3. **ElevenLabs → Developers → API Keys → Create key.** If ElevenLabs offers it, allow only
   **Speech to Text** and set a credit limit for the key. Copy the key.
4. **Supabase → Edge Functions → Secrets.** Add `ELEVENLABS_API_KEY` with this key.
5. **Edge Functions → Deploy a new function → Via Editor.** Name: `transcribe`.
   Replace the sample code with all of [`functions/transcribe/index.ts`](functions/transcribe/index.ts). Click **Deploy**.
6. In the function's **Details / Settings**, turn **Verify JWT** off. The function checks the site's address
   and its own limits instead.
   With the Supabase CLI the same is: `supabase functions deploy transcribe --no-verify-jwt`.
7. Commit and push `supabase-config.js`. Open the site, press the microphone and say «Маған нан мен сүт керек».
   While the phrase is recognised, the screen shows «Распознаю…».

## Settings

In `supabase-config.js`, `stt`:

- `"always"` (default): every phrase goes to the server.
- `"kazakh"`: only Kazakh phrases and iPhones. Russian stays on the free browser recognizer in Chrome and on Android.
  This costs about half as much.
- `"off"`: the browser recognizer only.

Optional secrets of the function:

| Secret | Default | Meaning |
|---|---|---|
| `STT_PER_IP_DAY` | 300 | requests a day from one visitor |
| `STT_PER_DAY` | 3000 | requests a day for the whole site |
| `STT_MODEL` | `scribe_v2` | ElevenLabs model |
| `STT_ORIGINS` | `https://beknazarberikbosyn-dot.github.io` | sites allowed to call the function (`localhost` is always allowed) |

## What it costs and how it is protected

- Scribe costs about $0.20 per hour of audio. Key terms (Kazakh commands, places and cities, under 100 words)
  add about 20%. One phrase is about 5–7 s, so 1,000 phrases cost about $0.40.
- Nothing is sent while nobody speaks. A phrase is at most 25 s (the function accepts up to 3 MB).
- Limits: 15 requests a minute and 300 a day per visitor, 3,000 a day for the site. Over the limit the site
  switches to the browser recognizer for an hour.
- Only a hash of the visitor's address is stored, not the address.
- Usage today, in the SQL Editor:
  `select day, count(*) as visitors, sum(n) as requests from stt_usage group by day order by day desc;`
