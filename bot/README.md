# Surplus Discord bot

A Discord companion for Surplus Planner that keeps the two of you on the plan:

- **Starts blank, set up by chatting.** A new bot has no numbers. When it first sees #financial-obligations it says hello and asks, one question at a time, what you want to do: your names, take-home pay, paydays, rent and bills, everyday spending, and what you're saving for. Answer in plain words (`45k`, `rent 18000`, `Japan trip 80k by December`, `skip`). It finishes with your plan as a chart and asks what you'd like to do next. Run **`/start`** any time to go through it again (your logged spending is kept).
- **Save up for something you saw online.** Paste a product link in #financial-obligations: Shopee, Lazada, DataBlitz, TikTok Shop, FB Marketplace, Carousell or any shop. The bot reads the name, price and picture and offers **Add as goal**, which opens a form already filled in (fix the price if it's off). Add words like `for Lea`, `by Dec 2027` or a price (`3500`) next to the link. Goals with a link get their price re-checked daily, and you're told when it drops or rises, with a button to update the target. `/want link:` does the same.
  The bot reads only what a shop publishes for link previews and search engines, plus Discord's own preview of your link. No AI, no logins, no private shop APIs. Some shops (often Shopee, Lazada, TikTok Shop and FB Marketplace) hide prices from automated visits, so then you just type the price; the link is still saved.
- **Nothing lost while it's off.** If the bot was off (say, the PC was shut down), on start it reads the messages sent in #financial-obligations since it was last on and processes them in order, dated when you sent them. Needs the **Read Message History** permission in the channel.
- **Smarter goal priorities.** Mark goals as *need*, *want* or *nice to have* (`/priority`). When goals compete for the same money, the bot simulates the months ahead under five rules (needs first, soonest first, smallest first, all at once, your own order), recommends the one that keeps needs on time, and says what fixes a late goal: a realistic date, a target that fits, or how much more per month (`/goalplan`). The default is *needs first, then soonest*.
- **Investments.** `/stock BDO` (or VOO, AAPL, PSEI, BTC) gives returns, volatility, Sharpe ratio, worst drop, trend, RSI, beta and a 0 to 100 screening score, with a price chart. `/watch add` builds a watchlist; `/invest` ranks it, values what you own, and checks you're ready (emergency fund, no high-interest debt). PSE prices come from Phisix, everything else from Yahoo Finance; histories are cached in `market.json` next to your data. It's screening on past prices, not advice.
- **Summaries as charts.** The daily update, `/today`, `/budget`, `/goals` and the setup summary come with a chart image: the last 7 days against your daily budget, each budget item against the plan, and goal progress grouped Shared / each partner. Charts are drawn on the bot itself, so no numbers go to a chart service. `CHARTS=off` turns them off.
- **Enter anything from Discord.** `/entry` opens forms already filled in with your current numbers: spending, goals, income, the whole budget, account balances (which also records the monthly check-in) and plan settings. Edit, submit, and the website updates within about 20 seconds.
- **Daily update** every morning (08:00, change with `/setup daily_hour:`, turn off with `daily:false`, or ask any time with `/today`): yesterday's spending and the month against the plan, today's allowance, items running hot, a goal check (this month's money in vs what each goal needs, grouped Shared / each partner), what you're saving for with countdowns, and what's coming up (next payday with each person's transfer, freelance BIR due dates, the PERA deadline).
- **Just type it.** In #financial-obligations, a message like `jeep 13` is logged straight away. Several lines work (`lunch 120`, `load 50`), as do `13 jeep`, `₱1,250 puregold`, `@Sam` and `yesterday` or `kahapon`. The bot replies with the budget item and what's left, with an Undo button. Normal chat is ignored.
- **Receipt photos, read without AI.** Post a photo in #financial-obligations. The bot reads it with Tesseract OCR running on the bot itself, then shows the merchant, total, date and budget item with Save / Edit / Discard buttons and an item picker. Claude is asked only if OCR can't find a total, and only when `ANTHROPIC_API_KEY` is set (`RECEIPT_AI=off` turns that off entirely).
- **One channel.** Nudges, alerts, payday and weekly messages and receipts all go to `#financial-obligations` (or `NOTIFY_CHANNEL`).
- **Your own paydays.** Any one or two days of the month, set with `/paydays first:7 second:22` or on the website's Income page (they stay in sync). With two paydays, each message carries half the month's transfers, savings and freelance tax set-aside.
- **Log spending from Discord.** `/log 12.50 grab home`, `/spent 84 Groceries`, or `/receipt` with a photo.
- **Alerts** when a budget item passes 80% and 100% of the plan's monthly target. A bill paid in full, like rent, doesn't trigger one.
- **Nudges**: a reminder in the evening, only on days nothing was logged.
- **Summaries**: a weekly check-in, a payday message with each person's joint-account transfer and savings moves, a month-end wrap-up with the summary sheet (also on request with `/summary`), and countdowns to the 31 December tax deadline.
- **Sync with the app.** The bot also hosts the web app. Open your private link on both phones, and entries from Discord and from either phone land in one shared log.

It runs on your own machine or server. Your data stays in one JSON file there.

## 1. Create the Discord app (5 minutes)

1. Go to <https://discord.com/developers/applications> and choose **New Application**. Name it, for example "Surplus".
2. Copy the **Application ID** from the General Information page. This is `DISCORD_APP_ID`.
3. Open **Bot** and choose **Reset Token**. Copy the token: it is `DISCORD_TOKEN`. Keep it secret. No privileged intents are needed.
4. Invite the bot to your server by opening this link with your Application ID filled in:

   ```
   https://discord.com/oauth2/authorize?client_id=YOUR_APP_ID&scope=bot+applications.commands&permissions=117760
   ```

   That grants View Channels, Send Messages, Embed Links and Attach Files, nothing more.
5. In Discord, turn on Developer Mode (Settings → Advanced). Right-click your server and choose **Copy Server ID**. This is `DISCORD_GUILD_ID`, which makes the commands appear instantly.

## 2. Run it

Requires Node.js 20.12 or newer.

```bash
cd bot
cp .env.example .env       # fill in DISCORD_TOKEN, DISCORD_APP_ID, DISCORD_GUILD_ID, TZ_NAME
npm install
npm start
```

You should see `Logged in as Surplus#1234` and `Registered 26 commands in your server`.

Receipt photos are read with Tesseract OCR on the bot. Claude is asked only when OCR finds no total and `ANTHROPIC_API_KEY` is set (`RECEIPT_AI=off` turns that off).

## 3. Connect it to your plan

1. Create a private channel named **#financial-obligations**. The bot greets you there and starts the setup chat. Just answer its questions. (If it doesn't, type **`/start`**.)
2. Each partner runs **`/iam`** once and picks their name, so entries and mentions go to the right person.
3. Optional: **`/setup`** changes the time zone and reminder hours. If you already built a plan in the claude.ai copy of the app, **`/sync`** with its file replaces the chat setup.
4. Optional but recommended: run **`/link`**. You get a private link (only you see it) to the web app hosted by the bot. Open it once on each phone. From then on the phones and Discord share one log automatically.

If you keep using the claude.ai copy of the app instead, move data by file: **`/export`** in Discord, then **Merge a file from the bot** on the Spend page.

## Commands

| Command | What it does |
|---|---|
| `/start` | Set up (or redo) your plan by chatting with the bot |
| `/entry [mode] [for]` | Pre-filled forms for anything: spending, add to a goal, new goal, edit or delete a goal (pick it from a list), income, budget, balances / monthly check-in, plan settings, about us. With no mode it posts a button panel; pin it. |
| `/log text` | Quick entry in plain words: `12.50 grab home`, `puregold 84 yesterday`, `45 dinner @Sam` |
| `/spent amount [item] [note] [who] [date]` | Log with the budget item picked from a list |
| `/receipt photo [item]` | Read a receipt photo (OCR, no AI) and confirm it. Posting a photo in the channel does the same. |
| `/payslip file [for]` | Read a payslip (PDF, screenshot or photo; no AI) and check it against the salary on the Income page. Posting a PDF in the channel does the same, and so does a photo that reads like a payslip. Buttons: Confirm, Edit, whose it is, Delete, and **Update salary** when the basic pay differs. Payslips dropped into `Payslips/` next to your data (or `PAYSLIP_DIR`; `off` turns it off) are read every minute; a subfolder named after one of you says whose they are. Read files are kept in `Payslips/Read/<year>/`, unreadable ones go to `Payslips/Unreadable/` with a note why. Locked PDFs open with the passwords saved on the PC (see `/statement`). |
| `/statement file` | Read a bank or e-wallet statement (GCash, Maya, Maribank, GoTyme, any bank; PDF, CSV or a screenshot; no AI). Posting the PDF or CSV in the channel does the same: PDFs are sorted into payslips and statements by what they say. The card shows the closing balance, money in and out, and which transactions are already logged (same amount within a few days), transfers, pay, and what's new, with a suggested budget item. Pick the Surplus account once (it's remembered per bank and card number): its balance is set from the latest statement and that month's net-worth check-in is saved. **Add to spending** adds the new ones; or tick them one by one in the app under Accounts > Bank statements. Files dropped into `Statements/` next to your data, or into your own subfolders of it like `Statements/GCash/` (or `STATEMENT_DIR`; `off` turns it off), are read every minute and kept in `Statements/Read/<year>/`. **Password-protected PDFs**: save the password on the PC with `node passwords.js add gcash` in this folder (typed hidden; `list`, `remove <label>`). Passwords stay in `~/.config/surplus/statement-passwords.json` (readable by you only), never in the data file, backups or Discord. Locked files wait in `Statements/Locked/` and open within a minute of adding the password. |
| `/goal goal amount` | Add money to a savings goal (negative takes some out) |
| `/goals` | Progress on every savings goal, and whether the order you've chosen gets them all there on time |
| `/goalplan [rule]` | Which goal first: the ways to prioritise compared, goals by year, fixes for late ones; `rule` switches |
| `/priority goal level` | Mark a goal as a need, a want or nice to have |
| `/stock symbol` | Analysis and chart for a stock or fund (BDO, ALI, VOO, AAPL, PSEI) |
| `/watch add/remove symbol` | Your investments watchlist |
| `/invest` | Watchlist ranked by score, what you own, and whether you're ready to invest |
| `/want link [for] [by] [price]` | Make a goal from a product link, with the shop's price as the target (or just paste the link in the channel) |
| `/today` | The daily update now |
| `/summary [month]` | A summary sheet image of this month so far, or `month:last` for last month: spending vs plan, where it went, the split by type, who logged what, goals and anything over target |
| `/budget` | This month against the plan, item by item |
| `/plan` | Savings moves, the joint-account split, and the tax deadline |
| `/undo` | Remove your last entry. Every log reply also has an Undo button. |
| `/iam person` | Say which partner you are |
| `/setup [timezone] [nudge_hour] [daily_hour] [daily] [backup] [payday1] [payday2]` | Send reminders to this channel; set reminder times and paydays; `backup:true` posts a weekly backup file |
| `/paydays first [second]` | Your paydays: any day of the month (31 = last day); add `second` if paid twice a month. Same setting as the website's Income page. |
| `/sync file` | Optional: load a plan built in the claude.ai copy of the app |
| `/export` | Get everything as a file to merge into the app |
| `/link` | Your private link to the synced web app |

## Notification schedule

All times are in the time zone set with `/setup`.

| When | Message |
|---|---|
| Daily at 08:00 (`daily_hour`) | Daily update: spending, goal check, what you're saving for, what's coming up |
| Daily at the nudge hour (default 21:00) | "Nothing logged today yet", with today's allowance. Only sent if nothing was logged. |
| Sunday 19:00 | Weekly check-in: last 7 days, month pace, items running hot, who logged what, streak |
| Each payday (e.g. 15th and 30th) 09:00 | Each person's joint-account transfer, PERA, goal transfers, investing and freelance tax set-aside (half each when paid twice a month) |
| Last day of the month 20:00 | Wrap-up: under or over target, and what to do with the difference |
| 30, 14, 7 and 1 days before 31 Dec, 10:00 | Tax deadline reminder (PERA contributions) |
| Immediately | A budget item crosses 80% or 100%, whether logged in Discord or on a phone |
| Immediately | A savings goal reaches 25%, 50%, 75% or 100% |

## Hosting

**Render, recommended:** `render.yaml` at the repository root sets everything up. Follow [docs/DEPLOY-RENDER.md](../docs/DEPLOY-RENDER.md).

The bot has to stay running for reminders and sync. Other options:

- **A spare computer or Raspberry Pi at home.** `npm start` under `pm2` or a systemd service.
- **A small VPS or a container host** such as Fly.io, Railway or Render. A Dockerfile is at the repository root:

  ```bash
  docker build -t surplus .
  docker run -d --name surplus --env-file bot/.env -v surplus-data:/data -p 8787:8787 surplus
  ```

For phones to reach the synced app, serve it over HTTPS at the address in `PUBLIC_URL`. A host's own domain works, as do Cloudflare Tunnel or Tailscale Funnel in front of a home machine.

## Privacy and security

See [docs/SECURITY.md](../docs/SECURITY.md) for the full picture. In short:

- **Only your household can use the bot.** The first two `/iam` claims lock it, or set `ALLOWED_USERS` to your Discord user IDs. It works only in your server, never in DMs.
- **The website is locked** until a device opens the `/link` address, which sets an HttpOnly sign-in cookie.
- Everything is in `DATA_FILE` on your machine, by default `bot/data/store.json`, which git ignores. Back it up.
- The web server serves only the app's own files (`index.html`, `css/`, `js/`). The sync API needs the private key from `/link`, and repeated wrong keys are refused.
- Treat the `/link` URL like a password. To change the key, set a new `APP_KEY` and restart, then run `/link` again.
- Receipt photos go to the Claude API only when OCR finds no total and `ANTHROPIC_API_KEY` is set. Otherwise they stay on the machine.

## Development

```bash
npm test     # command handlers, alerts, schedule, sync server (no Discord connection needed)
```

The bot reuses the app's engine (`../js/*.js`), so budgets, targets and plan numbers always match the app.
