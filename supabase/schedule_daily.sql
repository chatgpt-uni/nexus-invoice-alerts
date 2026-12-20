-- =====================================================================
-- NEXUS — (V1.6 file, kept for reference) once-a-day schedule. V1.7 replaces it with v17_upgrade.sql.
-- Run ONCE in Supabase → SQL Editor, AFTER the nexus-daily function is deployed.
-- Safe to run again: it replaces the schedule instead of adding a second one.
-- =====================================================================

-- 1. tools Supabase needs for scheduled jobs and web calls
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 2. a long random password shared by the schedule and the function, stored encrypted in Supabase Vault
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'nexus_cron_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(24), 'hex'), 'nexus_cron_secret', 'NEXUS daily automatic send');
  end if;
end $$;

-- 3. the daily schedule (replaces any earlier NEXUS schedule)
select cron.unschedule(jobid) from cron.job where jobname = 'nexus-daily-0930-ist';
select cron.schedule(
  'nexus-daily-0930-ist',
  '0 4 * * *',                      -- every day 04:00 UTC = 09:30 IST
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

-- 4. check: one row, schedule "0 4 * * *", active = true
select jobid, jobname, schedule, active from cron.job where jobname = 'nexus-daily-0930-ist';

-- 5. COPY the value shown below and save it as the Edge Function secret NEXUS_CRON_SECRET
select decrypted_secret as "copy this into NEXUS_CRON_SECRET" from vault.decrypted_secrets where name = 'nexus_cron_secret';
