# Put Surplus on Render with your Discord bot

You end up with:

- **A personal link**, `https://surplus-xxxx.onrender.com/?key=…`, that opens your planner on any phone or computer. Both partners see the same data, and it syncs with Discord.
- **The Discord bot** in your server, logging spending and goals and sending reminders.

It takes about 15 minutes. You need a GitHub account with access to this repository, a Render account, and a Discord account that can manage your server.

## What it costs

A Discord bot has to stay online and keep its data. Render's free instances sleep after 15 minutes without web traffic, and they can't have a persistent disk, so the bot would go quiet and forget everything. The Blueprint uses the cheapest paid instance (**Starter**) plus a **1 GB disk**. See <https://render.com/pricing> for current prices. Receipt reading through Claude, if you turn it on, is billed separately by Anthropic per receipt.

## 1. Create the Discord application (before deploying)

1. Open <https://discord.com/developers/applications>, choose **New Application** and name it "Surplus".
2. **General Information**: copy the **Application ID**.
3. **Bot**: choose **Reset Token** and copy the token. Keep it secret. You don't need any privileged intents.
4. Still under **Bot**, scroll to **Privileged Gateway Intents** and turn on **Message Content Intent**. This lets the bot see receipt photos you post in the channel. Without it everything else works, and `/receipt` still reads photos.
5. In the Discord app, go to Settings → Advanced and turn on **Developer Mode**. Then right-click your server and choose **Copy Server ID**.

Keep these three values handy for step 2.

## 2. Deploy the Blueprint

1. Fork this repository on GitHub (Render deploys from a repository you own).
2. In Render, choose **New → Blueprint** and connect your fork. Pick the `main` branch.
3. Render reads `render.yaml` and asks for the secret values:

   | Variable | Value |
   |---|---|
   | `DISCORD_TOKEN` | the bot token from step 1.3 |
   | `DISCORD_APP_ID` | the Application ID from step 1.2 |
   | `DISCORD_GUILD_ID` | your Server ID from step 1.4 |
   | `ANTHROPIC_API_KEY` | optional: lets `/receipt` read photos. Leave blank to skip. |

   Optional: `ALLOWED_USERS`, your two Discord user IDs, comma-separated (right-click your name → Copy User ID). This locks the bot to exactly those accounts. Without it, the first two people to run `/iam` claim it.

   `APP_KEY`, the secret in your personal link, is generated for you. The time zone is set to `Asia/Manila`; change `TZ_NAME` in Render if you need another.
4. Choose **Apply**. The first build takes a few minutes. When the service shows **Live**, note its address, such as `https://surplus-abcd.onrender.com`.

## 3. Open your personal link

1. In Render, open the **surplus** service, then **Environment**, and copy the value of `APP_KEY`.
2. Open `https://YOUR-SERVICE.onrender.com/?key=APP_KEY` on your phone. The key is saved on the device and removed from the address bar.
   Anyone else who opens the address sees only a locked page.
3. Go to the **Spend** page. The **Discord** card is now a setup checklist that shows what's done and what's next.

If you already entered your plan on the claude.ai version: there, open **Spend → Download file for the bot**. Then on your personal link, open **Spend → Merge a file from the bot** and pick that file. Your budget, goals and log move over.

## 4. Add the bot to your server

0. In your server, create a private text channel named **`#financial-obligations`** that only you two can see. The bot finds it by name and sends every nudge, alert, payday message and receipt there.

1. On the checklist, tap **Invite it to your server**. You can also open `https://discord.com/oauth2/authorize?client_id=APP_ID&scope=bot+applications.commands&permissions=117760`. Pick your server and authorise. The bot only asks for View Channels, Send Messages, Embed Links, Attach Files and Read Message History (to catch up on messages sent while it was off).
2. The bot registers its slash commands as soon as it joins. The checklist turns green within a minute. The bot starts blank: within a minute it says hello in #financial-obligations and asks what you want to set up. Answer in plain words (`45k`, `rent 18000`, `Japan trip 80k by December`, `skip`). At the end it shows your plan as a chart. Missed it? Type **`/start`**.
3. Each partner types **`/iam`** first and picks their name. That claims the bot for your household; after both of you have, nobody else can use it.
4. Paydays are asked in the setup chat. To change them later, type **`/paydays first:15 second:30`** with your own days. Leave out `second` if you're paid once a month; `31` means the last day. You can change them later in Discord or on the website's Income page. You can set `timezone`, `nudge_hour` (evening reminder) and `payday` (day of the month).
5. Type **`/entry`** and pin the message it posts. Its buttons open pre-filled forms for everything you'd otherwise enter on the website.
6. Optional: type **`/link`**. Discord shows you, and only you, the personal link again, ready to open on your partner's phone.

## 5. Try it

- `/entry` → **Income**: your salary form opens pre-filled; change it and submit, and you get the new payslip (net pay, SSS, PhilHealth, Pag-IBIG, tax).
- `/entry` → **Balances**: every account as `Name: balance`. Update the numbers to record this month's check-in.
- **Type `jeep 13`** in #financial-obligations: it's logged as ₱13 transport. One per line for several, `@Sam` for your partner, `yesterday` or `kahapon` for the date.
- **Paste a product link** (Shopee, Lazada, DataBlitz, TikTok Shop, FB Marketplace…) in #financial-obligations: the bot shows the name and price with an **Add as goal** button, then re-checks the price daily.
- **Post a photo of a receipt** in #financial-obligations: the bot reads it with OCR (no AI) and shows the merchant, total, date and budget item, with **Save**, **Edit** and **Discard** buttons.
- `/log 12.50 grab home`: logs spending and shows what's left for that budget item.
- `/goal Japan trip 200`: adds money to a savings goal and shows the progress bar.
- `/goals`, `/budget`, `/plan`: progress, this month's spending, and your savings moves.

From now on, the bot posts a **daily update** each morning at 08:00 (spending, goal check, what you're saving for, what's coming up; `/today` shows it any time),  a nudge on evenings with nothing logged, alerts when a budget item passes 80% and 100%, celebrates goal milestones (25, 50, 75, 100%), and sends Sunday, payday and month-end summaries.

## Updating

Render redeploys automatically when the branch changes. Your data is on the disk at `/data/store.json` and survives redeploys, with automatic backups (see [Backups](#backups)). Each deploy restarts the bot for a few seconds, because a service with a disk can't run two copies at once.

## Troubleshooting

| Symptom | Fix |
|---|---|
| Checklist says "Discord login failed" | `DISCORD_TOKEN` is wrong or was reset. Paste a fresh token in Render → Environment; the service restarts. |
| Bot online but no slash commands | Check that `DISCORD_GUILD_ID` is your server's ID, and that you invited the bot with the link above (it includes `applications.commands`). |
| Commands appear but reminders never post | Run `/setup` in the channel you want. |
| Personal link shows example data | Open it once with `?key=…` from Render's `APP_KEY`. Clearing the browser's site data forgets the key. |
| The bot greets you but doesn't answer your replies | **Message Content Intent** is off. Turn it on (Developer Portal → Bot → Privileged Gateway Intents → Save), then restart the service in Render. Meanwhile, start replies with `@Surplus`. The bot now says this itself when it can't read a message. |
| Photos posted in the channel get no reply | Turn on **Message Content Intent** (Developer Portal → Bot), then restart the service. Check the photo was posted in #financial-obligations. |
| A receipt is read wrong | Tap **Edit** and fix it before saving. A sharp, flat, well-lit photo works best. With `ANTHROPIC_API_KEY` set, Claude helps only when OCR finds no total. |
| Want a new personal link | Change `APP_KEY` in Render → Environment, redeploy, then use `/link`. The old link stops working. |

## Security

See [SECURITY.md](SECURITY.md): where the data lives, what protects it, and what to do if a link or token leaks.

## Backups

**No disk (Render's free plan)?** Keep your data in Supabase instead, for free: see [SUPABASE.md](SUPABASE.md).

Your data is one file, `/data/store.json`, on the Render disk. Deploys replace the code, never the disk. On top of that the bot keeps:

- **A backup at every start** (`/data/backups/store-startup-…`, last 15). Every deploy restarts the bot, so there's always a copy from just before new code ran.
- **A daily backup** (`/data/backups/store-daily-YYYY-MM-DD.json`, last 30 days).
- **Automatic recovery.** If the data file is damaged or missing, the bot keeps the damaged copy aside, restores the newest good backup and tells you in #financial-obligations. It never starts blank over data it couldn't read.
- **Optional copy outside Render:** `/setup backup:true` posts a backup file in #financial-obligations every week. It holds your household data, not the bot's keys. If the disk or the whole service is ever lost, deploy again and run `/sync` with the latest file.

**Check it's on the disk.** The website's Discord card shows **Data kept safe across deploys**. If it says *Not on a disk*, or the bot posts "Your data isn't safe yet", add a disk in Render (your service → **Disks** → mount path `/data`, 1 GB), set `DATA_FILE=/data/store.json`, run `/export` first, then redeploy.

**Restore a backup by hand** (Render → your service → **Shell**):

```sh
ls -lt /data/backups | head          # newest first
cp /data/backups/store-daily-2026-11-20.json /data/store.json
```

Then restart the service (**Manual Deploy → Restart service**).
