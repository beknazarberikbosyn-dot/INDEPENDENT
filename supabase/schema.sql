-- =====================================================================
-- INDEPENDENT — partner registration (ТОО / ИП) and admin selection
-- Run once in Supabase: Dashboard → SQL Editor → New query → paste → Run.
-- Safe to run again (idempotent where possible).
--
-- What the database itself guarantees (not only the web form):
--   * an application can be sent only by a signed-in user with a confirmed e-mail;
--   * БИН / ИИН pass the official check-digit algorithm, an ИП's ИИН holds a real
--     birth date, a ТОО's БИН has a legal-entity type digit;
--   * IBAN passes the ISO 13616 mod-97 check and is a Kazakh one (KZ, 20 chars);
--   * one active application per БИН/ИИН; at most 3 applications per user per day;
--   * the applicant cannot set the status, the admin comment or the reviewer;
--   * only admins (table public.admins) read all applications and decide;
--   * every decision is written to public.application_events (who, when, what);
--   * documents sit in a private bucket: the applicant sees only their own folder,
--     admins see everything, nobody else sees anything.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- validators ----------

-- БИН / ИИН check digit (Kazakhstan): weights 1..11, then 3..11,1,2; remainder 10 twice = invalid
create or replace function public.kz_id_valid(v text) returns boolean
language plpgsql immutable as $$
declare s int := 0; c int; i int;
begin
  if v is null or v !~ '^\d{12}$' then return false; end if;
  for i in 1..11 loop s := s + i * substr(v, i, 1)::int; end loop;
  c := s % 11;
  if c = 10 then
    s := 0;
    for i in 1..11 loop s := s + (((i + 1) % 11) + 1) * substr(v, i, 1)::int; end loop;
    c := s % 11;
    if c = 10 then return false; end if;
  end if;
  return c = substr(v, 12, 1)::int;
end $$;

-- ИИН of a person: check digit + a real birth date (YYMMDD) + century/sex digit 1..6
create or replace function public.kz_iin_valid(v text) returns boolean
language plpgsql immutable as $$
declare c int; y int; d date;
begin
  if not public.kz_id_valid(v) then return false; end if;
  c := substr(v, 7, 1)::int;
  if c < 1 or c > 6 then return false; end if;
  y := (case when c <= 2 then 1800 when c <= 4 then 1900 else 2000 end) + substr(v, 1, 2)::int;
  begin
    d := make_date(y, substr(v, 3, 2)::int, substr(v, 5, 2)::int);
  exception when others then return false;
  end;
  return d <= current_date - interval '16 years';
end $$;

-- БИН of a legal entity: check digit + YYMM of registration + type digit 4 (resident), 5 (non-resident), 6 (joint ИП)
create or replace function public.kz_bin_valid(v text) returns boolean
language plpgsql immutable as $$
begin
  return public.kz_id_valid(v)
     and substr(v, 3, 2)::int between 1 and 12
     and substr(v, 5, 1) in ('4', '5', '6');
end $$;

-- IBAN KZ: «KZ» + 2 check digits + 16 chars, ISO 13616 mod 97 = 1
create or replace function public.kz_iban_valid(v text) returns boolean
language plpgsql immutable as $$
declare r text; ch text; i int; m int := 0; n text;
begin
  if v is null or v !~ '^KZ\d{2}[0-9A-Z]{16}$' then return false; end if;
  r := substr(v, 5) || substr(v, 1, 4);
  for i in 1..length(r) loop
    ch := substr(r, i, 1);
    n := case when ch ~ '\d' then ch else (ascii(ch) - 55)::text end;
    m := ((m::text || n)::bigint % 97)::int;
  end loop;
  return m = 1;
end $$;

-- ---------- admins ----------

create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text,
  added_at timestamptz not null default now()
);
alter table public.admins enable row level security;
drop policy if exists "admin sees own row" on public.admins;
create policy "admin sees own row" on public.admins for select to authenticated using (user_id = auth.uid());

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admins where user_id = auth.uid());
$$;

-- ---------- applications ----------

create table if not exists public.partner_applications (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  applicant_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  applicant_email text not null,
  status text not null default 'new'
    check (status in ('new', 'review', 'needs_info', 'approved', 'rejected', 'withdrawn')),

  -- legal entity
  legal_form text not null check (legal_form in ('ip', 'too')),
  bin text not null,
  name text not null check (char_length(name) between 3 and 200),
  reg_date date not null check (reg_date between date '1991-12-16' and current_date),
  oked text not null check (oked ~ '^\d{2}\.\d{2}(\.\d)?$'),
  extra_oked text,
  tax_regime text not null check (tax_regime in ('general', 'simplified', 'patent', 'retail', 'self_employed')),
  vat_payer boolean not null default false,
  legal_address text not null check (char_length(legal_address) >= 8),
  actual_address text,
  head_name text not null check (char_length(head_name) >= 5),
  head_position text,
  head_iin text not null check (public.kz_iin_valid(head_iin)),

  -- bank
  bank_name text not null,
  bik text not null check (bik ~ '^[A-Z]{4}KZ[A-Z0-9]{2}$'),
  iban text not null check (public.kz_iban_valid(iban)),
  kbe text not null check (kbe in ('17', '19')),

  -- contacts
  contact_name text not null,
  contact_position text,
  contact_phone text not null check (contact_phone ~ '^\+77\d{9}$'),
  website text,

  -- services
  categories text[] not null check (cardinality(categories) between 1 and 12),
  cities text[] not null check (cardinality(cities) between 1 and 20),
  districts text,
  hours text not null,
  languages text[] not null check (cardinality(languages) >= 1),
  staff_count int not null check (staff_count between 1 and 100000),
  years_on_market numeric(4, 1) check (years_on_market >= 0),
  prices text not null check (char_length(prices) >= 10),
  license_number text,
  license_valid_to date,

  -- selection questionnaire and documents
  answers jsonb not null,
  docs jsonb not null default '[]'::jsonb,
  self_check jsonb,                    -- what the form could verify in the browser (informational only)

  consent_pd boolean not null check (consent_pd),
  consent_true boolean not null check (consent_true),
  consent_rules boolean not null check (consent_rules),

  admin_comment text,
  admin_score int check (admin_score between 0 and 100),
  reviewed_by uuid references auth.users (id),
  reviewed_at timestamptz,

  -- ИП: the ИИН of the entrepreneur; ТОО: a БИН of a legal entity
  constraint bin_matches_form check (
    (legal_form = 'ip' and public.kz_iin_valid(bin)) or (legal_form = 'too' and public.kz_bin_valid(bin))
  ),
  -- ИП: the entrepreneur is the head, the same ИИН
  constraint ip_head_is_owner check (legal_form <> 'ip' or head_iin = bin),
  -- ИП: Кбе 19, ТОО resident: 17
  constraint kbe_matches_form check ((legal_form = 'ip' and kbe = '19') or (legal_form = 'too' and kbe = '17')),
  -- pharmacy and medicine need a licence
  constraint licence_when_needed check (
    not (categories && array['pharmacy', 'medical']) or (license_number is not null and char_length(license_number) >= 5)
  ),
  constraint docs_is_array check (jsonb_typeof(docs) = 'array'),
  constraint answers_is_object check (jsonb_typeof(answers) = 'object')
);

create unique index if not exists partner_applications_one_active
  on public.partner_applications (bin) where status in ('new', 'review', 'needs_info', 'approved');
create index if not exists partner_applications_status on public.partner_applications (status, created_at desc);

create table if not exists public.application_events (
  id bigserial primary key,
  application_id uuid not null references public.partner_applications (id) on delete cascade,
  at timestamptz not null default now(),
  actor uuid default auth.uid(),
  actor_email text,
  kind text not null,                  -- submitted / status / reply / comment
  status text,
  message text
);
alter table public.application_events enable row level security;

-- how many applications this user sent in the last 24 h (used by the insert rule)
create or replace function public.my_recent_applications() returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.partner_applications
  where applicant_id = auth.uid() and created_at > now() - interval '1 day';
$$;

-- applicant fields cannot be forged: e-mail from the token, status «new», no admin fields
create or replace function public.partner_applications_before_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sign in first'; end if;
  if coalesce((auth.jwt() ->> 'email'), '') = '' then raise exception 'confirmed e-mail required'; end if;
  new.applicant_id := auth.uid();
  new.applicant_email := lower(auth.jwt() ->> 'email');
  new.status := 'new';
  new.admin_comment := null; new.admin_score := null; new.reviewed_by := null; new.reviewed_at := null;
  new.created_at := now(); new.updated_at := now();
  return new;
end $$;
drop trigger if exists partner_applications_before_insert on public.partner_applications;
create trigger partner_applications_before_insert before insert on public.partner_applications
  for each row execute function public.partner_applications_before_insert();

create or replace function public.partner_applications_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.application_events (application_id, actor, actor_email, kind, status, message)
  values (new.id, new.applicant_id, new.applicant_email, 'submitted', 'new', null);
  return new;
end $$;
drop trigger if exists partner_applications_after_insert on public.partner_applications;
create trigger partner_applications_after_insert after insert on public.partner_applications
  for each row execute function public.partner_applications_after_insert();

alter table public.partner_applications enable row level security;

drop policy if exists "applicant sends" on public.partner_applications;
create policy "applicant sends" on public.partner_applications for insert to authenticated
  with check (public.my_recent_applications() < 3);

drop policy if exists "applicant sees own, admin sees all" on public.partner_applications;
create policy "applicant sees own, admin sees all" on public.partner_applications for select to authenticated
  using (applicant_id = auth.uid() or public.is_admin());

-- no update / delete policies: changes go only through the functions below

drop policy if exists "events: own or admin" on public.application_events;
create policy "events: own or admin" on public.application_events for select to authenticated
  using (public.is_admin() or exists (select 1 from public.partner_applications a where a.id = application_id and a.applicant_id = auth.uid()));

-- ---------- decisions (admins) ----------

create or replace function public.review_application(app_id uuid, new_status text, comment text default null, score int default null)
returns public.partner_applications
language plpgsql security definer set search_path = public as $$
declare a public.partner_applications;
begin
  if not public.is_admin() then raise exception 'admins only'; end if;
  if new_status not in ('review', 'needs_info', 'approved', 'rejected') then raise exception 'bad status'; end if;
  if new_status in ('needs_info', 'rejected') and coalesce(trim(comment), '') = '' then
    raise exception 'write what is missing or why it is rejected';
  end if;
  update public.partner_applications
     set status = new_status, admin_comment = coalesce(nullif(trim(comment), ''), admin_comment),
         admin_score = coalesce(score, admin_score), reviewed_by = auth.uid(), reviewed_at = now(), updated_at = now()
   where id = app_id
  returning * into a;
  if not found then raise exception 'not found'; end if;
  insert into public.application_events (application_id, actor_email, kind, status, message)
  values (app_id, auth.jwt() ->> 'email', 'status', new_status, comment);
  return a;
end $$;

-- ---------- applicant: answer a request for more information, or withdraw ----------

create or replace function public.reply_to_review(app_id uuid, message text, new_docs jsonb default '[]'::jsonb)
returns public.partner_applications
language plpgsql security definer set search_path = public as $$
declare a public.partner_applications;
begin
  select * into a from public.partner_applications where id = app_id and applicant_id = auth.uid();
  if not found then raise exception 'not found'; end if;
  if a.status <> 'needs_info' then raise exception 'nothing was requested'; end if;
  if coalesce(trim(message), '') = '' then raise exception 'empty reply'; end if;
  if jsonb_typeof(new_docs) <> 'array' then raise exception 'bad docs'; end if;
  -- only files from the applicant's own folder
  if exists (select 1 from jsonb_array_elements(new_docs) d where (d ->> 'path') not like auth.uid()::text || '/%') then
    raise exception 'bad file path';
  end if;
  update public.partner_applications
     set status = 'review', docs = docs || new_docs,
         answers = jsonb_set(answers, '{replies}', coalesce(answers -> 'replies', '[]'::jsonb) ||
                   jsonb_build_array(jsonb_build_object('at', now(), 'text', left(message, 3000)))),
         updated_at = now()
   where id = app_id
  returning * into a;
  insert into public.application_events (application_id, actor_email, kind, status, message)
  values (app_id, auth.jwt() ->> 'email', 'reply', 'review', left(message, 3000));
  return a;
end $$;

create or replace function public.withdraw_application(app_id uuid)
returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.partner_applications set status = 'withdrawn', updated_at = now()
   where id = app_id and applicant_id = auth.uid() and status in ('new', 'review', 'needs_info');
  if not found then raise exception 'cannot withdraw'; end if;
  insert into public.application_events (application_id, actor_email, kind, status)
  values (app_id, auth.jwt() ->> 'email', 'status', 'withdrawn');
end $$;

-- the documents listed in an application must be in the applicant's own folder
create or replace function public.partner_docs_own_folder() returns trigger
language plpgsql as $$
begin
  if exists (select 1 from jsonb_array_elements(new.docs) d where (d ->> 'path') not like new.applicant_id::text || '/%') then
    raise exception 'bad file path';
  end if;
  return new;
end $$;
drop trigger if exists partner_docs_own_folder on public.partner_applications;
create trigger partner_docs_own_folder before insert on public.partner_applications
  for each row execute function public.partner_docs_own_folder();

-- ---------- approved partners: public list for the assistant (no personal data) ----------

drop function if exists public.approved_partners(text);
create or replace function public.approved_partners(city text default null)
returns table (id uuid, name text, categories text[], cities text[], districts text, hours text, languages text[], prices text, website text, contact_phone text)
language sql stable security definer set search_path = public as $$
  select id, name, categories, cities, districts, hours, languages, prices, website, contact_phone
    from public.partner_applications
   where status = 'approved' and (city is null or city = any (cities))
   order by name;
$$;

revoke all on function public.review_application(uuid, text, text, int) from public, anon;
revoke all on function public.reply_to_review(uuid, text, jsonb) from public, anon;
revoke all on function public.withdraw_application(uuid) from public, anon;
grant execute on function public.review_application(uuid, text, text, int) to authenticated;
grant execute on function public.reply_to_review(uuid, text, jsonb) to authenticated;
grant execute on function public.withdraw_application(uuid) to authenticated;
grant execute on function public.approved_partners(text) to anon, authenticated;
grant execute on function public.is_admin() to authenticated;

-- ---------- documents: private bucket ----------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('partner-docs', 'partner-docs', false, 10485760, array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "partner docs: upload to own folder" on storage.objects;
create policy "partner docs: upload to own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'partner-docs' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "partner docs: own or admin" on storage.objects;
create policy "partner docs: own or admin" on storage.objects for select to authenticated
  using (bucket_id = 'partner-docs' and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

-- demo face check (facecheck.js): the applicant agrees that the two face crops are deleted after the decision;
-- only an admin may delete them, and only these files (name starts with "face_")
drop policy if exists "partner docs: admin deletes face photos" on storage.objects;
create policy "partner docs: admin deletes face photos" on storage.objects for delete to authenticated
  using (bucket_id = 'partner-docs' and public.is_admin() and storage.filename(name) like 'face\_%');

-- =====================================================================
-- After the first admin has signed in once on admin.html, make them an admin
-- (replace the e-mail):
--   insert into public.admins (user_id, email)
--   select id, email from auth.users where email = 'admin@example.kz'
--   on conflict do nothing;
-- =====================================================================
