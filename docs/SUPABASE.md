# Keep your data in Supabase (free)

Use this if your Render service has no disk, for example on Render's **free** plan. Without a disk, Render wipes the bot's files on every deploy and every restart, so your data resets. With Supabase, the bot keeps everything in a free Postgres database, and Render's local files are only a cache.

It takes about 5 minutes and needs no code changes.

## 1. Create the project

1. Sign up at <https://supabase.com> and choose **New project**.
2. Name it `surplus`, set a database password (store it in your password manager; the bot doesn't need it), and pick the region **Southeast Asia (Singapore)**.
3. Wait a minute for it to finish setting up.

## 2. Create the table

Open **SQL Editor** → **New query**, paste this and click **Run**:

```sql
create table if not exists surplus_store (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
-- No policies: the table can't be read with the public (anon/publishable) key,
-- only with the secret key the bot uses.
alter table surplus_store enable row level security;
```

You should see "Success. No rows returned".

## 3. Copy two values

- **Project URL**, like `https://abcdefgh.supabase.co`. Find it under the **Connect** button, or **Project Settings → Data API**.
- **Secret key**, under **Project Settings → API Keys**. Either the **secret** key (`sb_secret_…`) or, on the legacy tab, the **service_role** key (`eyJ…`). **Not** the publishable/anon key.

Treat the secret key like a password. Paste it only into Render, never into chat or the repository.

## 4. Add them in Render

Render → your service → **Environment** → add:

| Key | Value |
|---|---|
| `SUPABASE_URL` | your Project URL |
| `SUPABASE_SECRET_KEY` | your secret key |

Save, and the service redeploys.

## 5. Check it works

- On the website's Discord card, **Data kept safe across deploys** shows *In Supabase, with daily backups · last saved …*.
- In Supabase → **Table Editor** → `surplus_store`, you'll see a row `main` (your live data) and rows `daily-YYYY-MM-DD` (one backup per day, last 30 kept).
- If something's wrong, Render's **Logs** say what: a wrong key, a missing table, or Supabase not reachable.

## What happens when…

- **You push new code or Render restarts:** the bot loads `main` from Supabase before doing anything, so nothing resets.
- **Supabase is briefly unreachable at start:** the bot retries for about 30 seconds. With no local copy it then stops rather than start blank and overwrite your data, and Render restarts it.
- **Supabase is unreachable while running:** saves keep going to the local cache and retry every 30 seconds.
- **You want an old version back:** in Table Editor, copy the `data` of a `daily-…` row into the `main` row, then restart the service in Render.

## Free-tier notes

- **Supabase free:** 500 MB of database, far more than you'll need (a year of entries is well under 5 MB). Free projects pause after a week with no activity. The bot saves at least daily, which keeps the project active. If it ever pauses, click **Restore** in Supabase.
- **Render free:** web services sleep after 15 minutes without web visits, and a sleeping bot can't post reminders. To keep it awake, add a free monitor (UptimeRobot or cron-job.org) that opens `https://<your-service>.onrender.com/api/health` every 10 minutes. One service running all month fits in Render's free hours. The Starter plan avoids the sleep entirely.
