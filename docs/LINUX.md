# Set up Surplus on Arch Linux / CachyOS (from scratch)

**Prefer Docker?** Follow [DOCKER.md](DOCKER.md) instead: same result, in a container. Use one or the other, not both.

When you're done:

- **Surplus runs in the background** as a service. It starts by itself when the PC boots (even before you log in), and restarts if it ever crashes. No window to keep open.
- **Your data is saved on your PC** in `~/SurplusData`, with automatic backups.
- **Discord works as before:** typing `jeep 13`, receipt photos, product links, the setup chat, daily updates with charts.
- **The website** runs at `http://localhost:8787` on this PC, and on your phones over home Wi-Fi.

It takes about 15 minutes. Every command below works in **fish** (CachyOS's default shell) and in bash. Copy them one line at a time.

---

## Step 0. Have these ready

1. **Turn off the Render copy, if you made one.** Two copies with the same bot token answer every message twice. In Render, open your service → **Settings** → **Suspend service**.
2. **Your bot token.** Go to <https://discord.com/developers/applications>, open your app, then **Bot** → **Reset Token** → **Copy**. Keep it somewhere private for a few minutes; you'll paste it in Step 3. Resetting is fine: it just logs out any old copy.
3. **Message Content Intent is on.** On the same **Bot** page, under *Privileged Gateway Intents*, the switch should be on. **Save Changes** if you changed it.
4. **Your Server ID.** In Discord, open **Settings → Advanced** and turn on **Developer Mode**. Then right-click your server's icon → **Copy Server ID**.

## Step 1. Install the tools

```sh
sudo pacman -Syu --needed nodejs npm git github-cli
```

Check that it worked (any version 20 or newer is fine):

```sh
node -v
```

## Step 2. Download the app

The repository is private, so sign in to GitHub first:

```sh
gh auth login
```

Answer: **GitHub.com** → **HTTPS** → **Yes** (authenticate Git) → **Login with a web browser**. Copy the code it shows, press Enter, and approve it in the browser.

Then download the app into `~/finance-planner`:

```sh
gh repo clone devyaegis/finance-planner ~/finance-planner
```

## Step 3. Install and start Surplus

```sh
cd ~/finance-planner/bot
./install-linux.sh
```

What happens:

1. It installs what Surplus needs (a minute or two the first time).
2. It asks for your Discord details:
   - **Bot token:** paste it (it shows as `*****`) and press Enter.
   - **Application ID:** paste it (Developer Portal → your app → General Information).
   - **Server ID:** paste it.
   - **Time zone:** press Enter for `Asia/Manila`.

   These are saved only on this PC, in `~/finance-planner/bot/.env`, readable only by your user.
3. It sets Surplus up as a background service, starts it, and opens the website in your browser, already signed in.

At the end you'll see something like:

```
Surplus is running in the background.
  Website on this PC:  http://localhost:8787/?key=…
  Phones on your Wi-Fi: http://192.168.1.23:8787/?key=…
  Your data:           ~/SurplusData/store.json
```

## Step 4. Set it up in Discord

1. If you haven't yet, create a private text channel called **`#financial-obligations`** that only the two of you can see.
2. The bot says hello there within a minute and asks what you want to set up. Answer in plain words. (If it doesn't greet you, type `/start`.)
3. Each of you types **`/iam`** once and picks your name.
4. Optional but recommended: **`/setup backup:true`**. The bot then posts a backup file in the channel every week, a copy off your PC.

## Step 5. Phones (optional)

In Discord, type **`/link`**. Only you can see the reply, which has two links:

- one for this PC;
- one for **phones on the same Wi-Fi**. Open it once on each phone, and it remembers you after that. Away from home, use Discord.

If the phone link doesn't open, your firewall is blocking it. Check with:

```sh
sudo ufw status
```

If it says `Status: active`, allow your home network to reach Surplus:

```sh
sudo ufw allow from 192.168.0.0/16 to any port 8787 proto tcp
```

(If you use firewalld instead: `sudo firewall-cmd --permanent --add-port=8787/tcp` and then `sudo firewall-cmd --reload`.)

## Step 6. Keep the PC awake

The bot only answers while the PC is on and awake. If it sleeps, Discord messages wait, and missed reminders are sent when it wakes (same day).

- **KDE Plasma (CachyOS default):** System Settings → **Power Management** → *On AC Power* → set **When inactive** to *Do nothing* (or turn off *Suspend session*). Turning the screen off is fine.
- **GNOME:** Settings → **Power** → **Automatic Suspend** → off when plugged in.

---

## When your PC is off

- **Your data is safe on the PC.** Every change is written to disk straight away, so turning the PC off (or a power cut) loses nothing. The files are readable only by your user account.
- **Keep typing in Discord.** While the PC is off, the bot can't answer, but Discord keeps your messages. When the PC starts, the bot reads everything sent in #financial-obligations since it was last on (up to 30 days), in order: `jeep 13` entries are logged with the day you sent them, and receipt photos and product links get their usual cards. Each reply is marked "Sent …, while I was off", and a summary follows.
- **Slash commands don't wait.** `/entry`, `/goal` and other slash commands only work while the bot is running; Discord says "The application did not respond". Use plain messages (`jeep 13`, a photo, a link) while the PC is off.
- **The website is off too** while the PC is off; it's served from the PC.
- **The bot needs Read Message History** in the channel to catch up. New invites include it. If you invited the bot before, open the channel → **Edit Channel → Permissions**, pick the Surplus bot (or its role) and allow **Read Message History**. The bot tells you if it's missing.
- **For a locked-down PC:** your data sits in plain files on the drive, protected by your account's file permissions. For protection if the PC or drive is stolen, use full-disk encryption (LUKS; CachyOS offers it during install). Check with `lsblk -f`: an encrypted drive shows `crypto_LUKS`.

## Everyday commands

| To… | Run |
|---|---|
| See if it's running | `systemctl --user status surplus` |
| Watch what it's doing | `journalctl --user -u surplus -f` (Ctrl+C to stop watching) |
| Restart it | `systemctl --user restart surplus` |
| Stop it | `systemctl --user stop surplus` |
| Start it again | `systemctl --user start surplus` |
| Get your website link again | `/link` in Discord, or `journalctl --user -u surplus \| grep key=` |
| Change the Discord token or Server ID | `cd ~/finance-planner/bot` then `node setup.js` then `systemctl --user restart surplus` |

## Updating to a new version

```sh
cd ~/finance-planner
git pull
./bot/install-linux.sh
```

The installer only reinstalls packages if they changed, then restarts the service. Your data in `~/SurplusData` is never touched.

## Your data and backups

| What | Where |
|---|---|
| Your data | `~/SurplusData/store.json` |
| Market prices (cache) | `~/SurplusData/market.json`: price histories for the Investments tab; safe to delete, it re-downloads |
| Backups | `~/SurplusData/backups/`: one at every start (last 15) and one per day (last 30) |
| Discord settings | `~/finance-planner/bot/.env` (private: never share or commit it) |

**Restore a backup:**

```sh
ls -lt ~/SurplusData/backups | head
systemctl --user stop surplus
cp ~/SurplusData/backups/store-daily-2026-11-20.json ~/SurplusData/store.json
systemctl --user start surplus
```

Use the file name of the backup you want in place of `store-daily-2026-11-20.json`.

**Copies off the PC (pick one or more):**

- `/setup backup:true` in Discord: a weekly backup file in your private channel. To restore on a new PC, install Surplus and run `/sync` with the file.
- An external drive or another folder: `rsync -a ~/SurplusData/ /run/media/$USER/YourDrive/SurplusData/`
- Supabase, a free online database that keeps a live copy (see [SUPABASE.md](SUPABASE.md)). Add `SUPABASE_URL=…` and `SUPABASE_SECRET_KEY=…` lines to `bot/.env`, then restart.

## Troubleshooting

| What you see | Fix |
|---|---|
| `node: command not found` | `sudo pacman -S --needed nodejs npm` |
| `./install-linux.sh: Permission denied` | `chmod +x install-linux.sh` and run it again |
| `gh repo clone` says not found | Run `gh auth login` again with the GitHub account that has access to the repository. |
| Status says `failed` | `journalctl --user -u surplus -n 50` shows why. The usual cause is a wrong token: run `node setup.js` in `bot/`, paste a fresh one, and restart. |
| "Port 8787 is already in use" | Another copy is running. Stop it, or add `PORT=8790` to `bot/.env` and restart. |
| Every message is answered twice | The Render copy is still running. Suspend it (Step 0.1), or reset the token and run `node setup.js` with the new one. |
| The bot greets you but ignores your replies | Message Content Intent is off (Step 0.3). Turn it on, then `systemctl --user restart surplus`. |
| Phone link won't open | Same Wi-Fi? Then the firewall (Step 5). |
| It stops when you log out | `loginctl enable-linger $USER` (the installer normally does this). |

## Uninstall

```sh
~/finance-planner/bot/install-linux.sh --uninstall
```

This stops and removes the service. Your data stays in `~/SurplusData` until you delete that folder yourself.
