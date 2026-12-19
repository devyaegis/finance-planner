# Run Surplus on your own computer

**On Linux (Arch, CachyOS, other systemd distros):** follow [LINUX.md](LINUX.md) instead. It runs Surplus as a background service that starts at boot.

Everything runs on your desktop: the Discord bot, the website and your data. Discord still works for quick adds (`jeep 13`), receipt photos, the setup chat, reminders and charts, because the bot connects out to Discord; nothing has to reach your computer from the internet. The website at `http://localhost:8787` has the full planner: payslip, freelance tax, budget, goals, spending history.

**The catch:** the bot only answers while your computer is on and Surplus is running. Reminders that fall due while it's off are sent when it starts again (same day).

## 1. One-time setup (10 minutes)

1. **Install Node.js:** the **LTS** version from <https://nodejs.org>. Accept the defaults.
2. **Get the app:** on GitHub, open this repository, then **Code → Download ZIP**, and unzip it somewhere like `Documents/finance-planner`. (Or clone it with GitHub Desktop, which makes updating easier.)
3. **If you also deployed it on Render, turn that copy off.** Only one copy of the bot may run with your token, or every message gets answered twice. In Render → your service → **Settings → Suspend service**. You can delete the service later.
4. **Have your Discord details ready:**
   - **Bot token:** Developer Portal → your app → **Bot → Reset Token → Copy**. Resetting is fine: it just stops any other copy from logging in.
   - **Server ID:** in Discord, Settings → Advanced → **Developer Mode** on, then right-click your server → **Copy Server ID**.
   - Make sure **Message Content Intent** is on (Developer Portal → Bot).

## 2. Start it

- **Windows:** double-click **`Start Surplus (Windows).bat`**.
- **Mac:** double-click **`Start Surplus (Mac).command`**. If macOS blocks it, right-click it → **Open** → **Open**. If it won't run at all, open Terminal and type `bash ` (with a space), drag the file into the window and press Enter.

The first time, it installs what it needs (a minute or two), then asks for the bot token, Application ID (already filled in), Server ID and time zone. Those are saved only on your computer, in `bot/.env`.

Then your browser opens the website, already signed in, and the bot comes online in Discord. **Keep the window open**; closing it stops Surplus.

In **#financial-obligations**, reply to the bot's hello to do the setup chat, or type `/start`. Each of you types `/iam` once.

## 3. Day to day

- **Discord:** type `jeep 13`, paste a product link to save up for it, post receipt photos, `/entry` for forms, `/goal`, `/today`. Same as before.
- **Website on this computer:** the link printed in the window, or `/link` in Discord.
- **Website on your phones:** `/link` also gives a link for phones **on the same Wi-Fi** as the computer. Open it once on each phone. (Away from home, use Discord.)

## Where your data is

| What | Where |
|---|---|
| Your data | `SurplusData/store.json` in your home folder (`C:\Users\<you>\SurplusData` on Windows, `/Users/<you>/SurplusData` on Mac) |
| Backups | `SurplusData/backups/`: one at every start (last 15) and one per day (last 30) |
| Discord settings | `bot/.env` in the app folder (keep it private) |

The data folder is separate from the app, so downloading a new version, or deleting and re-unzipping the app, never touches your data.

**A copy off the computer (recommended):**

- `/setup backup:true` in Discord posts a backup file in #financial-obligations every week. If the computer dies, install Surplus on another one and run `/sync` with the latest file.
- Or keep the data folder in a cloud-synced folder. Add a line to `bot/.env` such as `DATA_FILE=C:\Users\<you>\OneDrive\SurplusData\store.json`, then move your `SurplusData` contents there.
- Or add Supabase (see [SUPABASE.md](SUPABASE.md)). It works locally too, as a live off-site copy.

## Start automatically

- **Windows:** press Win+R, type `shell:startup`, Enter. Right-click in that folder → **New → Shortcut** and pick `Start Surplus (Windows).bat`.
- **Mac:** System Settings → General → **Login Items** → **+** and pick `Start Surplus (Mac).command`.

To keep the bot answering, stop the computer from sleeping while it's plugged in (Windows: Settings → System → Power; Mac: System Settings → Displays/Battery → Advanced, "Prevent automatic sleeping when the display is off").

## Updating

Download the new ZIP (or **Fetch/Pull** in GitHub Desktop), unzip it over the old folder or alongside it, copy `bot/.env` across if needed, and start it again. Your data stays in `SurplusData`.

## Troubleshooting

| Problem | Fix |
|---|---|
| "Node.js is not installed" | Install the LTS from nodejs.org, then close and reopen the launcher. |
| "Port 8787 is already in use" | Surplus is already running in another window. Use that one, or close it first. |
| Every message answered twice | The Render copy is still running. Suspend it (step 1.3), or reset the bot token and run `npm run setup` in `bot/` with the new one. |
| "Discord login failed" | The token is wrong or was reset. In the `bot` folder run `npm run setup` and paste a fresh token. |
| Phone link doesn't open | The phone must be on the same Wi-Fi. Allow Node.js through the firewall when Windows asks (Private networks). |
