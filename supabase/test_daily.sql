-- =====================================================================
-- NEXUS — DRY RUN of the automatic send (sends nothing, changes nothing)
-- Run part A, wait about 10 seconds, then run part B to see the answer.
-- =====================================================================

-- A. ask nexus-daily what it WOULD send today
--    (to preview another day, replace '{"dryRun":true}' with '{"dryRun":true,"date":"2026-12-01"}')
select net.http_post(
  url     := 'https://unkaomhnbbvfgfddyawh.supabase.co/functions/v1/nexus-daily',
  headers := jsonb_build_object('Content-Type', 'application/json',
             'x-nexus-cron', (select decrypted_secret from vault.decrypted_secrets where name = 'nexus_cron_secret')),
  body    := '{"dryRun":true}'::jsonb,
  timeout_milliseconds := 150000
) as request_id;

-- B. read the answer (status_code 200; "wouldSend" = what the run would send (add "slot":"11:00" to preview a later send time), "skipped" = what it would skip and why)
select id, status_code, content::jsonb as answer, created
from net._http_response order by created desc limit 1;

-- C. (any time) history of the automatic runs (every 30 minutes, 06:30–21:00 IST)
-- select status, start_time, return_message from cron.job_run_details
-- where jobid = (select jobid from cron.job where jobname = 'nexus-every-30-min') order by start_time desc limit 10;

-- D. (to stop automatic sending completely)
-- select cron.unschedule(jobid) from cron.job where jobname = 'nexus-every-30-min';
