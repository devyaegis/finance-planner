# Run Surplus with Docker (Arch Linux / CachyOS)

Surplus runs in one Docker container on your PC:

- **Your data stays on your PC**, in `~/SurplusData`, owned by your user, with automatic backups. Rebuilding, updating or removing the container never touches it.
- **It starts by itself** when the PC boots and restarts if it crashes (`restart: unless-stopped`).
- **Discord works as before:** typing `jeep 13`, receipt photos (read inside the container, no AI), product links, the setup chat, daily updates with charts.
- **The website** is at `http://localhost:8787` on this PC, and on your phones over home Wi-Fi.

Everything below works in **fish** (CachyOS's default shell) and in bash.

---

## Step 0. Have these ready

1. **Turn off any other copy of the bot.** The same bot token in two places answers every message twice.
   - Render: your service → **Settings → Suspend service**.
   - If you installed the non-Docker service from [LINUX.md](LINUX.md), remove it: `~/finance-planner/bot/install-linux.sh --uninstall`.
2. **Bot token:** <https://discord.com/developers/applications> → your app → **Bot → Reset Token → Copy**.
3. **Message Content Intent** is on (same **Bot** page). **Save Changes** if you turned it on.
4. **Server ID:** in Discord, Settings → Advanced → **Developer Mode** on, then right-click your server → **Copy Server ID**.

## Step 1. Install Docker and Git

```sh
sudo pacman -Syu --needed docker docker-compose docker-buildx git github-cli
sudo systemctl enable --now docker
sudo usermod -aG docker $USER
```

**Log out and back in** (or reboot) so the last line takes effect. Then check:

```sh
docker run --rm hello-world
```

It should print "Hello from Docker!".

> Being in the `docker` group gives your user admin-level control of Docker. That's normal for a personal PC. If you'd rather not, skip the `usermod` line and put `sudo` before `./surplus-docker.sh` below; the script still keeps your data in your own home folder.

## Step 2. Download the app

```sh
gh auth login
```

Choose **GitHub.com → HTTPS → Yes → Login with a web browser**, copy the code it shows, press Enter, and approve it in the browser. Then:

```sh
gh repo clone devyaegis/finance-planner ~/finance-planner
cd ~/finance-planner
```

## Step 3. Set up and start

```sh
./surplus-docker.sh
```

The first time:

1. It builds the image (a few minutes).
2. It asks for your Discord details:
   - **Bot token:** paste it (it shows as `*****`) and press Enter.
   - **Application ID:** paste it (Developer Portal → your app → General Information).
   - **Server ID:** paste it.
   - **Time zone:** press Enter for Asia/Manila.

   These are saved in `~/finance-planner/.env`, readable only by you.
3. It starts the container and prints your links:

```
Surplus is running in Docker. It restarts by itself after a reboot.
  Website on this PC:   http://localhost:8787/?key=…
  Phones on your Wi-Fi: http://192.168.1.23:8787/?key=…
  Your data:            /home/you/SurplusData
```

Open the first link. It signs this browser in, and you won't need the key again.

## Step 4. Set it up in Discord

1. Create a private text channel **`#financial-obligations`** for just the two of you, if you haven't.
2. The bot says hello there and asks what you want to set up. Answer in plain words, or type `/start`.
3. Each of you types **`/iam`** once.
4. Recommended: **`/setup backup:true`**, so a backup file is posted in the channel every week, a copy off your PC.

## Step 5. Phones (optional)

`/link` in Discord, or `./surplus-docker.sh link`, gives a link for phones **on the same Wi-Fi**. Open it once on each phone.

If it doesn't open, check `sudo ufw status`. If it says active:

```sh
sudo ufw allow from 192.168.0.0/16 to any port 8787 proto tcp
```

(Docker publishes ports through its own firewall rules, so this is often not needed.)

To keep the website on this PC only, edit `docker-compose.yml` and change the port line to `"127.0.0.1:${SURPLUS_PORT:-8787}:8787"`, then run `./surplus-docker.sh`.

## Step 6. Keep the PC awake

The bot only answers while the PC is on. In KDE: System Settings → **Power Management** → *On AC Power* → **When inactive: Do nothing**. Turning the screen off is fine.

---

## When your PC is off

- **Your data is safe on the PC.** Every change is written to disk straight away, so turning the PC off (or a power cut) loses nothing. The files are readable only by your user account.
- **Keep typing in Discord.** While the PC is off, the bot can't answer, but Discord keeps your messages. When the PC starts, the bot reads everything sent in #financial-obligations since it was last on (up to 30 days), in order: `jeep 13` entries are logged with the day you sent them, and receipt photos and product links get their usual cards. Each reply is marked "Sent …, while I was off", and a summary follows.
- **Slash commands don't wait.** `/entry`, `/goal` and other slash commands only work while the bot is running; Discord says "The application did not respond". Use plain messages (`jeep 13`, a photo, a link) while the PC is off.
- **The website is off too** while the PC is off; it's served from the PC.
- **The bot needs Read Message History** in the channel to catch up. New invites include it. If you invited the bot before, open the channel → **Edit Channel → Permissions**, pick the Surplus bot (or its role) and allow **Read Message History**. The bot tells you if it's missing.
- **For a locked-down PC:** your data sits in plain files on the drive, protected by your account's file permissions. For protection if the PC or drive is stolen, use full-disk encryption (LUKS; CachyOS offers it during install). Check with `lsblk -f`: an encrypted drive shows `crypto_LUKS`.

## Everyday commands

Run these in `~/finance-planner`:

| To… | Run |
|---|---|
| Start, or apply an update | `./surplus-docker.sh` |
| Show your website links | `./surplus-docker.sh link` |
| Watch the logs | `./surplus-docker.sh logs` (Ctrl+C to stop watching) |
| Stop / start / restart | `./surplus-docker.sh stop`, `start`, `restart` |
| Change the token or Server ID | `./surplus-docker.sh setup` |
| See status and health | `docker ps --filter name=surplus` (shows `healthy` when the website answers) |

## Updating

```sh
cd ~/finance-planner
git pull
./surplus-docker.sh
```

This rebuilds the image and swaps the container. Your data in `~/SurplusData` stays as it is.

## Your data and backups

| What | Where on your PC |
|---|---|
| Your data | `~/SurplusData/store.json` |
| Market prices (cache) | `market.json` in the data folder: price histories for the Investments tab; safe to delete, it re-downloads |
| Backups | `~/SurplusData/backups/`: one at every start (last 15) and one per day (last 30) |
| Settings (token etc.) | `~/finance-planner/.env` (private: never share or commit it; Git already ignores it) |

**Restore a backup:**

```sh
./surplus-docker.sh stop
ls -lt ~/SurplusData/backups | head
cp ~/SurplusData/backups/store-daily-2026-11-20.json ~/SurplusData/store.json
./surplus-docker.sh start
```

Use the file name of the backup you want in place of `store-daily-2026-11-20.json`.

**Copies off the PC:**

- `/setup backup:true` in Discord: a weekly backup file in your private channel. On a new PC, set up again and run `/sync` with it.
- An external drive: `rsync -a ~/SurplusData/ /run/media/$USER/YourDrive/SurplusData/`
- Supabase (free, live copy; see [SUPABASE.md](SUPABASE.md)): add `SUPABASE_URL=…` and `SUPABASE_SECRET_KEY=…` to `~/finance-planner/.env`, then `./surplus-docker.sh restart`.

**Keep the app and data on another drive** (for example `/media/you/Cache`):

1. The drive must be mounted **at boot** (an `/etc/fstab` entry), not only when you open it in the file manager. Otherwise Docker starts before the drive is there. Check with `findmnt /media/you/Cache`; the KDE Partition Manager can add a mount at boot.
2. Use a Linux filesystem (ext4, btrfs, xfs). On NTFS or exFAT, file owners and private permissions (the `.env` file) don't work properly.
3. Add `SURPLUS_DATA=/media/you/Cache/SurplusData` to `.env`, then run `./surplus-docker.sh`.

If the drive isn't mounted when Surplus starts, the container refuses to start instead of starting with no data. Mount the drive and run `./surplus-docker.sh start`.

## Options

Add these to `~/finance-planner/.env`, then `./surplus-docker.sh restart`:

| Setting | What it does |
|---|---|
| `ALLOWED_USERS=id1,id2` | Only these two Discord accounts can use the bot (right-click your name → Copy User ID) |
| `NOTIFY_CHANNEL=finance` | Use a different channel name |
| `RECEIPT_AI=off` | Never use Claude for receipts (it's only a fallback, and only if `ANTHROPIC_API_KEY` is set) |
| `CHARTS=off` | Text only, no chart images |

To use a different port on this PC, run `SURPLUS_PORT=8790 ./surplus-docker.sh`.

## Troubleshooting

| What you see | Fix |
|---|---|
| `permission denied … docker.sock` | You haven't logged out and in since `usermod`. Do that, or use `sudo ./surplus-docker.sh`. |
| `Can't talk to Docker` | `sudo systemctl enable --now docker` |
| Logs say `Discord login failed … Check DISCORD_TOKEN` | `./surplus-docker.sh setup` and paste a fresh token. |
| Logs say `Can't reach Discord yet … retrying` | The internet isn't up yet (it retries every 30 s), or a VPN or firewall blocks Discord. |
| `port is already allocated` | Something else uses 8787 (perhaps the non-Docker service). Remove it (Step 0.1), or use `SURPLUS_PORT=8790 ./surplus-docker.sh`. |
| Every message is answered twice | Another copy is running: Render or the non-Docker service (Step 0.1). |
| The bot greets you but ignores replies | Turn on Message Content Intent (Step 0.3), then `./surplus-docker.sh restart`. |
| `~/SurplusData` files are owned by root | It was once started without the script. Fix with `sudo chown -R $USER: ~/SurplusData`, then `./surplus-docker.sh`. |

## Remove it

```sh
cd ~/finance-planner
docker compose down
docker image rm surplus:local
```

Your data stays in `~/SurplusData` until you delete that folder yourself.
