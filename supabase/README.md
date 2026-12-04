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

## Limits of the free plan

- Supabase sends only a few e-mails per hour with its own mail server.
  For real use, connect your own SMTP in **Authentication → SMTP Settings** (for example, Resend, Brevo or Mailgun).
- 500 MB database, 1 GB files. A project with no activity for a week is paused; open the dashboard to resume it.
