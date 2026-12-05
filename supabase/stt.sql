-- Limits for the speech recognition function (supabase/functions/transcribe).
-- Run once in Supabase → SQL Editor. Safe to run again.
--
-- One row per visitor per day. The visitor's address is not stored, only a hash of it.
-- Only the function (service role) can use this: the site's anon key has no access.

create table if not exists public.stt_usage (
  day     date    not null default current_date,
  ip_hash text    not null,
  n       integer not null default 0,
  primary key (day, ip_hash)
);

alter table public.stt_usage enable row level security;
-- no policies: anon and authenticated users can neither read nor write it
revoke all on public.stt_usage from anon, authenticated;

-- Counts one request. Returns false when the visitor or the whole site is over the daily limit.
create or replace function public.stt_take(p_ip text, p_ip_limit integer, p_day_limit integer)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  total integer;
  mine  integer;
begin
  select coalesce(sum(n), 0) into total from stt_usage where day = current_date;
  if total >= p_day_limit then
    return false;
  end if;

  insert into stt_usage (day, ip_hash, n) values (current_date, p_ip, 1)
  on conflict (day, ip_hash) do update set n = stt_usage.n + 1
  returning n into mine;

  -- keep a month of history
  if random() < 0.01 then
    delete from stt_usage where day < current_date - 30;
  end if;

  return mine <= p_ip_limit;
end;
$$;

revoke all on function public.stt_take(text, integer, integer) from public, anon, authenticated;
grant execute on function public.stt_take(text, integer, integer) to service_role;

-- How many requests today (run in the SQL Editor to watch the usage):
--   select day, count(*) as visitors, sum(n) as requests from stt_usage group by day order by day desc;
