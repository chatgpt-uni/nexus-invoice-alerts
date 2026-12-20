-- =====================================================================
-- NEXUS V1.7 — ROLLBACK (only if you go back to V1.6.2)
-- Use together with: Netlify → Deploys → the last V1.6 deploy → "Publish deploy",
-- and Supabase → Edge Functions → nexus-daily → paste back nexus-daily_index_v1.6.2.ts.
-- Keeps all data. API key tables are left in place (harmless when unused).
-- =====================================================================

-- 1. back to one automatic run a day at 09:30 IST; no watchdog
select cron.unschedule(jobid) from cron.job where jobname in ('nexus-every-30-min', 'nexus-watchdog-1000-ist', 'nexus-daily-0930-ist');
select cron.schedule(
  'nexus-daily-0930-ist',
  '0 4 * * *',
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

-- 2. the V1.6 write rule (allows the 'member' role again, which V1.6 screens still offer)
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('super','admin','member'));
create or replace function public.nexus_can_write(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when public.nexus_role() is null then false
    when p = 'base' then public.nexus_role() = 'super'
    when public.nexus_role() in ('super','admin') then true
    else (p like 'status/%' or p like 'dates/%' or p like 'sent/%' or p like 'history/%'
          or p like 'replies/%' or p like 'feedback/%' or p like 'entOn/%'
          or p in ('master','testMode','changesSinceBackup','lastBackup'))
  end
$$;

-- check
select jobname, schedule, active from cron.job where jobname like 'nexus%';
