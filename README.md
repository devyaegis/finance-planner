# Surplus Planner

A Philippines personal finance planner for individuals and couples: payslip, taxes and government contributions, a savings plan that protects your lifestyle, goals, spending tracking with receipt scanning, and a Discord bot.

![The Overview page: the monthly amount the plan puts to work, net worth, take-home pay, tax and where your pay goes](docs/screenshots/overview.png)

## Goal

Most budgeting apps tell you to spend less. Surplus starts from the life you want to keep: you mark which spending is essential, which is lifestyle you won't give up, and which is flexible, and the planner sends every spare peso to the most valuable place after Philippine tax and contributions. For couples it also answers who pays what. The Discord bot keeps the plan alive day to day, so logging a jeepney fare is as quick as typing `jeep 13`.

## Features

- **Payslip and taxes.** Income tax under the TRAIN law and SSS, PhilHealth and Pag-IBIG from the 2026 contribution tables, per payday or per month, for employees, freelancers (8% vs graduated, with quarterly set-asides), self-employed, voluntary, OFW and kasambahay members.
- **A savings plan that protects your lifestyle.** Essential and protected lifestyle items are never touched; only flexible items are trimmed, by a percentage you choose. The plan works through a priority list (emergency fund, high-interest debt, goals, PERA, Pag-IBIG MP2, index investing) and recalculates tax at every step.
- **Couples mode.** Each partner is taxed separately; spending and accounts are tagged yours, mine or ours; shared bills and savings go through a joint account split by equal share of pay, by take-home or 50/50.
- **Goals.** Targets with dates, the monthly amount each needs, on-track status, five ways to prioritise competing goals compared month by month, and where to keep the money.
- **Spending tracking.** Quick entry in plain words (`45 dinner @Sam`), receipt photos read by OCR, every budget item against its monthly target, a daily allowance and a month-end projection.
- **Future.** A year-by-year projection in today's money against your current path, a 300-path Monte Carlo band, the earliest retirement age and an SSS pension estimate.
- **Documents.** Payslips and bank or e-wallet statements (PDF, CSV or a photo, including password-protected PDFs) are read without AI and checked against the plan.
- **Discord bot.** Sets up your plan by chatting, logs spending from plain messages and receipt photos, sends budget alerts, a daily update, payday and month-end summaries as chart images, and hosts the synced web app for both partners' phones.

| Income & tax | Goals |
|---|---|
| ![Semi-monthly payslip for two partners: basic salary, SSS, PhilHealth, Pag-IBIG, withholding tax and net pay](docs/screenshots/payslip.png) | ![Goals: amounts needed per month and five ways to prioritise compared](docs/screenshots/goals.png) |
| **Spend** | **Plan** |
| ![Quick spending entry and every budget item against its monthly target](docs/screenshots/spend.png) | ![The 12-month plan in priority order, with the tax saved at each step](docs/screenshots/plan.png) |

| Future | Phone | Discord summary |
|---|---|---|
| ![Net worth by age, plan against current path, with a Monte Carlo band](docs/screenshots/future.png) | ![The Overview page on a phone](docs/screenshots/mobile-overview.png) | ![Month summary image posted by the bot](docs/screenshots/discord-summary.png) |

All screenshots use the built-in example household (Alex and Sam); none of the figures are real.

## How taxes and contributions are computed

The numbers follow these references, and the test suite (`tests/ph-reference.test.js`) checks their published figures to the centavo:

| What | Reference | Rule used |
|---|---|---|
| Freelance / mixed income | [taxcalculator.com.ph 8% vs graduated guide](https://taxcalculator.com.ph/guides/8-percent-vs-graduated-income-tax) | 8% of freelance gross (minus ₱250,000 only if there's no job; up to ₱3M; replaces the 3% percentage tax), or graduated: salary + gross less 40% OSD or actual expenses, plus 3% percentage tax. The app shows both and recommends the cheaper. Employers withhold on salary only, so the app shows a quarterly amount and a monthly set-aside. |
| Income tax and withholding | [taxcalculator.com.ph](https://taxcalculator.com.ph) | TRAIN graduated rates (2023 onward). Annualise basic pay, minus SSS, PhilHealth and Pag-IBIG, plus 13th month and bonuses above ₱90,000; tax for the year ÷ 12 = monthly withholding. De minimis allowances and minimum-wage pay are exempt. |
| SSS | [SSS calculator](https://taxcalculatorphilippines.com/sss-contribution-calculator) | 15% of the Monthly Salary Credit (₱5,000 to ₱35,000, ₱500 brackets): 5% employee, 10% employer plus EC (₱10, or ₱30 from a ₱15,000 credit). Credit above ₱20,000 goes to the MPF. Self-employed, voluntary, OFW (minimum credit ₱8,000) and kasambahay rules included. |
| PhilHealth | [PhilHealth calculator](https://taxcalculatorphilippines.com/philhealth-contribution-calculator) | 5% of basic salary, ₱10,000 floor and ₱100,000 ceiling, split 50/50. Self-employed pay the full 5%; land-based OFWs ₱2,400 a year; the employer pays all for a kasambahay under ₱5,000. |
| Pag-IBIG | [Pag-IBIG calculator](https://taxcalculatorphilippines.com/pag-ibig-contribution-calculator) | 2% employee (1% at ₱1,500 and below) and 2% employer, on up to ₱10,000 (₱200 each at most). Self-employed, voluntary and OFW members pay both shares. |

All figures live in [`js/rules.js`](js/rules.js), so a yearly update means editing one file. Earlier versions also covered Singapore and the US; those rules are still in the engine, but the app runs on Philippine rules only.

Simplifications: projections are in real (inflation-adjusted) terms; MP2 is projected at the portfolio's return; "current path" assumes money you don't spend stays in a bank account. This is a planning tool, not tax or investment advice. Check figures with the BIR, SSS, PhilHealth and Pag-IBIG before filing.

## Install

Requirements: Node.js 20.12 or newer. Python 3 is only used by `npm start` to serve the static app.

```bash
git clone https://github.com/devyaegis/finance-planner.git
cd finance-planner
cd bot && npm ci && cd ..     # only needed for the bot and its tests
```

The web app itself has no dependencies or build step.

### Run as an app

Surplus can open in its own window, with its own icon and taskbar button (PySide6 + Qt WebEngine):

- **Linux (KDE and others):** `./install-app.sh` adds **Surplus** to the app menu and a `surplus` command (`--remove` takes them away; your data stays).
- **Windows:** `powershell -ExecutionPolicy Bypass -File install-app.ps1` adds a Start menu shortcut.
- **Without installing:** `./surplus.sh` or `surplus.bat`.

The window uses the Surplus server if it is already running (for example `surplus.service` from `bot/install-linux.sh`) and signs in with your household key from the data file, so the Discord bot and your data stay exactly as they are. Otherwise it starts the server while the window is open and stops it on close. Only one window opens at a time, and it remembers its size and zoom.

## Usage

### Web app on its own

```bash
npm start                     # serves the app on http://localhost:8080
```

Or open `index.html` directly in a browser. It starts with the example household; choose **Start blank** to enter your own numbers. To get one self-contained HTML file you can open offline:

```bash
node tools/bundle.js          # writes dist/surplus-planner.html
```

### Bot and synced web app

The bot also serves the web app with a sync API, so Discord and both partners' phones share one spending log.

```bash
cp bot/.env.example bot/.env  # fill in DISCORD_TOKEN, DISCORD_APP_ID, DISCORD_GUILD_ID
npm run bot                   # starts the bot and the web app on http://localhost:8787
```

Without `DISCORD_TOKEN` it runs the web app and sync only. On start it prints a private link (`/?key=...`); open it once on each device to sign in. See [bot/README.md](bot/README.md) for creating the Discord app, the full command list and the notification schedule.

Other ways to run it:

| Where | How | Guide |
|---|---|---|
| Your Windows or Mac computer | Double-click `Start Surplus (Windows).bat` or `Start Surplus (Mac).command` | [docs/RUN-LOCALLY.md](docs/RUN-LOCALLY.md) |
| Linux, as a systemd user service | `bot/install-linux.sh` | [docs/LINUX.md](docs/LINUX.md) |
| Docker | `./surplus-docker.sh` (uses `docker-compose.yml`) | [docs/DOCKER.md](docs/DOCKER.md) |
| Render | `render.yaml` Blueprint | [docs/DEPLOY-RENDER.md](docs/DEPLOY-RENDER.md) |
| Supabase as storage | `SUPABASE_URL` and `SUPABASE_SECRET_KEY` | [docs/SUPABASE.md](docs/SUPABASE.md) |

The Roadmap page can also show savings plans published to the bot's `PUT /api/jarvis-plans` endpoint by [Jarvis](https://github.com/devyaegis/project-jarvis), a separate personal assistant; the calculators on the Tools page (`js/calc.js`) are shared with it.

## Configuration

The bot reads `bot/.env` (template: [`bot/.env.example`](bot/.env.example)). Main settings:

| Variable | Purpose |
|---|---|
| `DISCORD_TOKEN`, `DISCORD_APP_ID`, `DISCORD_GUILD_ID` | Your Discord application, its bot token and your server |
| `ALLOWED_USERS` | Optional. Discord user IDs allowed to use the bot; otherwise the first two `/iam` claims lock it |
| `TZ_NAME` | Time zone for reminders and summaries (default `Asia/Manila`) |
| `NOTIFY_CHANNEL` | Channel for reminders, alerts and receipts (default `financial-obligations`) |
| `PORT`, `PUBLIC_URL` | Web server port, and the address used by `/link` |
| `APP_KEY` | Secret in the private sign-in link; generated on first start if blank |
| `DATA_FILE` | Where the household's JSON data is kept (default: `SurplusData/store.json` in your home folder) |
| `RECEIPT_AI`, `ANTHROPIC_API_KEY` | Optional. Ask Claude to read a receipt only when OCR finds no total (`RECEIPT_AI=off` never does) |
| `PAYSLIP_DIR`, `STATEMENT_DIR` | Folders watched for payslips and statements (`off` turns them off) |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY` | Optional. Keep the data in Supabase instead of a local file |
| `CHARTS` | `off` turns off chart images in Discord |

## Tests

```bash
npm test             # engine: tax, contributions, plan, goals, spending, payslips, statements
npm run test:bot     # bot: commands, onboarding, OCR, payslip and statement reading, sync server, storage
```

Both suites use the built-in `node:test` runner and need no Discord connection. The payslip and receipt fixtures in `bot/test/fixtures/` are generated, fictional documents.

## Privacy

- **Web app on its own:** your data stays in your browser's local storage. Nothing is sent anywhere.
- **With the bot:** everything is in one JSON file (`DATA_FILE`) on the machine that runs it, or in your own Supabase project if you configure one. The website is locked until a device opens the private link, which sets an HttpOnly sign-in cookie, and the bot answers only your household.
- Receipts, payslips and statements are read on the machine with Tesseract OCR and PDF.js. Receipt photos go to the Claude API only if you set `ANTHROPIC_API_KEY`. Charts are drawn locally.
- Passwords for locked PDFs are kept in your user config folder, never in the data file, backups or Discord.

See [docs/SECURITY.md](docs/SECURITY.md) for where each piece of data lives and how to secure a deployment.

## Project layout

```
index.html          app shell
css/styles.css      design tokens and layout
js/rules.js         tax and contribution figures
js/tax.js           tax engines
js/planner.js       spending, balances, prioritised plan, health checks
js/projection.js    yearly projection, Monte Carlo, earliest retirement
js/goals.js         savings goals; js/strategy.js compares ways to prioritise them
js/spend.js         quick entry, receipt parsing, month summaries, log merging
js/payslip.js       payslip reading; js/statement.js bank and e-wallet statements
js/calc.js          calculators shared with the bot
js/sync.js          sync with the bot's server (only when served by it)
js/data.js          example households, storage
js/app.js           UI, charts (Chart.js), routing
tests/              engine tests
tools/bundle.js     single-file build
bot/                Discord bot and sync server (reuses js/)
docs/               deployment, security and screenshots
```

## License

[MIT](LICENSE)
