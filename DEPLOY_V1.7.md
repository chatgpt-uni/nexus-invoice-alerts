# NEXUS V1.7 — how to deploy (one release, everything at once)

Time needed: about 45 minutes. Do it on a day with no 9:30 run problems pending, ideally in the afternoon (after that day's 9:30 run).

**Never put in GitHub:** `NEXUS_base_data.json`, `NEXUS_v17_setup.json`, the Supabase service_role key, the script secret, the cron secret.
**Do not replace `site/config.js`** — your live one already has the project URL and the public key. This package leaves it out on purpose.

---

## 0. Before you start (5 min)
1. NEXUS → Settings → Backup & restore → **Download backup**. Keep the file.
2. Netlify → Deploys → note the current live deploy (that is your one-click way back).
3. Apps Script → keep a copy of the current `Code.gs` (select all → copy into a text file).

## 1. Apps Script — Email service v1.2 (5 min)
1. Open the NEXUS Email Service script → replace all of `Code.gs` with `apps-script/Code.gs` from this package → Save.
2. Deploy → **Manage deployments** → pencil (Edit) → Version: **New version** → Deploy. (The web-app address stays the same.)
3. Nothing else changes: test/live mode, secret and log sheet stay as they are.
   New in v1.2: the "reset your password" email (it always goes to the person who asked, even in test mode).

## 2. Supabase — server functions (10 min)
Supabase → Edge Functions:
1. **nexus-daily** → Code → replace everything with `supabase/functions/nexus-daily/index.ts` → Deploy. (Verify JWT stays **OFF**.)
2. **nexus-admin** → replace with `supabase/functions/nexus-admin/index.ts` → Deploy → Details → **Verify JWT: OFF**
   (it checks the sign-in itself; this is needed so “Forgot password?” works before someone is signed in).
3. **Create a new function `nexus-api`** → paste `supabase/functions/nexus-api/index.ts` → Deploy → **Verify JWT: OFF**
   (other systems call it with a NEXUS API key, not a sign-in).
4. `nexus-mail` — no change.
5. Secrets — no change. (nexus-admin uses the existing NEXUS_SCRIPT_URL and NEXUS_SCRIPT_SECRET.)

## 3. Supabase — password reset address (2 min)
Authentication → URL Configuration:
- Site URL: `https://nexus-invoicealerts.netlify.app`
- Redirect URLs → Add: `https://nexus-invoicealerts.netlify.app/`

## 4. Supabase — database (3 min)
SQL Editor → paste `supabase/v17_upgrade.sql` → Run. The last results should read:
- roles = `super, admin`; members left = `0`; api tables = `2`
- jobs: `nexus-every-30-min | 0,30 1-15 * * * | true` and `nexus-watchdog-1000-ist | 30 4 * * * | true`

## 5. Website (GitHub → Netlify) (5 min)
In the GitHub repo `chatgpt-uni/nexus-invoice-alerts`, replace these files with the ones in this package and commit:
- `site/index.html`, `site/cloud.js`, `netlify.toml`
- add `supabase/functions/nexus-api/index.ts`, `supabase/v17_upgrade.sql`, `supabase/v17_rollback.sql`, `apps-script/Code.gs`, `DEPLOY_V1.7.md`
- replace `supabase/functions/nexus-daily/index.ts`, `supabase/functions/nexus-admin/index.ts`, `supabase/test_daily.sql`
Netlify publishes automatically (1 production deploy = 15 credits). Wait until it shows **Published**.

## 6. First sign-in as Super Admin (5 min)
1. Open NEXUS, sign in. The footer must say **V1.7**.
2. A blue box asks for the **V1.7 setup file** → choose `NEXUS_v17_setup.json` (sent separately — never put it in GitHub; it holds client names). It adds, once: Sanjana in People; Ryan Group (Sumasree / Shravya) and Jaipuriar School, Navi Mumbai (Shiney / Sanjana) as clients; the finance name list; Mothers Public School Puri as a lost branch of Mother's Group.
3. **Order Book & Clients** → Choose file → `Invoice_Book_17.12.2026.xlsx` → review → **Apply**.
   Expected (tested on your 16 Dec backup): 221 new, 19 amount changes, 1 removed; 131 names kept backend-only; finance data 503 lines, 0 unknown names. Small differences are normal if anything changed in NEXUS since 16 Dec.
4. Open `NEXUS_v17_release_check.xlsx` and act on it (record renewals that happened — Podar first; check OPJU's contract dates).

## 7. Checks after deploying (10 min)
| # | Check | How | Expected |
|---|---|---|---|
| 1 | Sign-in works through the NEXUS address | Sign out and in again | Signs in; Settings → Usage & credits starts counting requests |
| 2 | Forgot password | Sign out → “Forgot password?” → your email | “Check your email”; the email arrives; link opens “Choose a new password” |
| 3 | Admin view | Sign in as any Admin | No Email ON pill, no system boxes, Settings shows 4 tabs only |
| 4 | Email through the script | Any invoice → Email preview → Send test email | Arrives in test inbox with [TEST] |
| 5 | Confirm request | Dashboard → Due now → a “Confirm invoice (25 days before)” item → Preview | To = Account Manager + Supporting person, no CC, Confirm/Hold links |
| 6 | Dry run | SQL Editor → `supabase/test_daily.sql` parts A then B | status 200, `wouldSend` list, `slot` shown |
| 7 | Next 9:30 run | Your inbox next morning | “NEXUS automatic send …” summary by ~9:35 |
| 8 | Watchdog | Next day after 10:00: `select status, return_message from cron.job_run_details where jobid=(select jobid from cron.job where jobname='nexus-watchdog-1000-ist') order by start_time desc limit 3;` | `succeeded`; no ALARM email |
| 9 | API key | Settings → API keys → Create “Test” → then Revoke it | Key shown once; revoked shows red |

## Rolling back (only if something is badly wrong)
1. Netlify → Deploys → the last V1.6 deploy → **Publish deploy**.
2. Supabase → nexus-daily → paste back `nexus-daily_index_v1.6.2.ts` → Deploy.
3. SQL Editor → run `supabase/v17_rollback.sql`.
4. Apps Script → Manage deployments → Edit → pick the previous version → Deploy (optional; v1.2 is backwards compatible).
Your data stays. Anything entered in V1.7-only fields (confirm answers, part payments, contracts, branches) is kept in the database and comes back if you deploy V1.7 again.
