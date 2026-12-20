-- =====================================================================
-- NEXUS V1.7 — database upgrade
-- Run ONCE in Supabase → SQL Editor, AFTER the three updated functions (nexus-daily, nexus-admin, nexus-api)
-- are deployed. Safe to run again. It only ADDS or REPLACES NEXUS's own items — no NEXUS data is deleted.
-- =====================================================================

-- 1. Two roles only: Super Admin and Admin. Every Member becomes Admin.
update public.profiles set role = 'admin' where role = 'member';
do $$
declare c text;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.profiles'::regclass and contype = 'c' and pg_get_constraintdef(oid) ilike '%role%'
  loop execute format('alter table public.profiles drop constraint %I', c); end loop;
  alter table public.profiles add constraint profiles_role_check check (role in ('super','admin'));
end $$;

-- 2. Who may change which NEXUS data. Rows written only by the server (automatic-run records,
--    password-reset throttling) can't be changed from a browser; the starting data stays super-admin only.
create or replace function public.nexus_can_write(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when public.nexus_role() is null then false
    when p like 'autorun/%' or p like 'pwreset/%' then false
    when p = 'base' then public.nexus_role() = 'super'
    else public.nexus_role() in ('super','admin')
  end
$$;

-- 3. NEXUS API keys (read-only access for Argus and other systems).
--    Only the server functions can read or write these tables (row-level security on, no policies).
create table if not exists public.nexus_api_keys (
  id           uuid primary key default gen_random_uuid(),
  name         text not null check (length(trim(name)) between 1 and 60),
  prefix       text not null,
  key_hash     text not null unique,          -- SHA-256 of the key; the key itself is never stored
  created_by   text,
  created_at   timestamptz not null default now(),
  revoked_at   timestamptz,
  revoked_by   text,
  last_used_at timestamptz
);
create table if not exists public.nexus_api_log (
  id       bigserial primary key,
  key_id   uuid references public.nexus_api_keys(id),
  at       timestamptz not null default now(),
  resource text,
  ok       boolean not null,
  rows     integer not null default 0,
  note     text
);
create index if not exists nexus_api_log_at on public.nexus_api_log (at desc);
alter table public.nexus_api_keys enable row level security;
alter table public.nexus_api_log  enable row level security;
revoke all on public.nexus_api_keys, public.nexus_api_log from anon, authenticated;

-- 4. Automatic sending every 30 minutes between 06:30 and 21:00 IST (each client has its own send time;
--    default 09:30). Replaces the old once-a-day schedule. Uses the same secret as before.
select cron.unschedule(jobid) from cron.job where jobname in ('nexus-daily-0930-ist', 'nexus-every-30-min');
select cron.schedule(
  'nexus-every-30-min',
  '0,30 1-15 * * *',                -- UTC 01:00–15:30 = IST 06:30–21:00, every 30 minutes
  $job$
  select net.http_post(
    url     := 'https://unkaomhnbbvfgfddyawh.supabase.co/functions/v1/nexus-daily',
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'x-nexus-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'nexus_cron_secret')),
    body    := '{}'::jsonb,
    timeout_milliseconds := 150000
  );
  $job$
);

-- 5. 10:00 IST watchdog: if the 9:30 run left no record today, the super admin gets an alarm email.
select cron.unschedule(jobid) from cron.job where jobname = 'nexus-watchdog-1000-ist';
select cron.schedule(
  'nexus-watchdog-1000-ist',
  '30 4 * * *',                     -- 04:30 UTC = 10:00 IST
  $job$
  select net.http_post(
    url     := 'https://unkaomhnbbvfgfddyawh.supabase.co/functions/v1/nexus-daily',
    headers := jsonb_build_object(
                 'Content-Type', 'application/json',
                 'x-nexus-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'nexus_cron_secret')),
    body    := '{"watchdog": true}'::jsonb,
    timeout_milliseconds := 60000
  );
  $job$
);

-- 6. CHECKS — every line should match what is written next to it
select 'roles' as check, string_agg(distinct role, ', ') as result, 'super, admin' as expected from public.profiles;
select 'members left' as check, count(*)::text as result, '0' as expected from public.profiles where role = 'member';
select 'api tables' as check, count(*)::text as result, '2' as expected from information_schema.tables
  where table_schema = 'public' and table_name in ('nexus_api_keys','nexus_api_log');
select jobname, schedule, active from cron.job where jobname like 'nexus%' order by jobname;
--   expected: nexus-every-30-min | 0,30 1-15 * * * | true
--             nexus-watchdog-1000-ist | 30 4 * * * | true
