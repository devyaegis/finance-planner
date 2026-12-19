# Where your data lives and how it's protected

## The flow

```
 You and your partner
   │  /log 120 jollibee   /goal Japan trip 2000   /receipt (photo)
   ▼
 Discord ──────────► Surplus bot (your Render service) ◄──────── Your phones
 (data entry)          one data file: /data/store.json        (private link, organises it:
                        on a disk attached to the service       budgets, goals, plan, payslip)
                              │
                              └─► Claude API, only for receipt photos, only if ANTHROPIC_API_KEY is set
```

Discord is for quick entry. The website is where everything is organised. Both read and write the **same single file** on your Render service.

## What is stored where

| Place | What | Who can see it |
|---|---|---|
| **Render disk** `/data/store.json` | Everything: income, budget, accounts, goals, spending log, plan settings, who's linked | Only processes in your Render service. Anyone who can sign in to your Render account can open a shell and read it, so protect that account. |
| **Your phones' browsers** | A sign-in cookie (HttpOnly, so page scripts can't read it) and a working copy of the plan | Anyone holding your unlocked phone |
| **Discord** | The messages: your commands, the bot's replies, alerts and summaries, with amounts | Members of the channel, and Discord itself. Discord messages are not end-to-end encrypted. |
| **GitHub** (this repository) | Only the code and `render.yaml`. No financial data and no tokens. | Anyone who can see the repository |
| **Anthropic** (optional) | Receipt photos sent to read the total. The bot doesn't keep the photo. | Handled under Anthropic's API terms |
| **claude.ai version** of the app | Its own separate copy, in that browser only | You, on that device |

## What protects it

**The website**
- Nothing is served until a device signs in with the personal link (`/link`). Strangers who find the address get a "This Surplus is private" page, not the app.
- The link's key is swapped for a sign-in cookie on first visit and removed from the address bar. The cookie is HttpOnly (scripts can't read it) and SameSite=Strict (other websites can't use it), and it's only sent over HTTPS on Render.
- The key is 144 bits of randomness. Guessing it is not feasible, and repeated wrong keys are refused.
- HTTPS everywhere (Render provides the certificate). Security headers block framing, sniffing and loading scripts from unexpected places.
- Only the app's own files are public to signed-in devices. The bot's code, its settings and the data file are never served.
- **Sign out of a device:** Spend page → Discord card → "Sign out of this device", or open `/logout`.

**The Discord bot**
- It answers only your household. The first two people to run `/iam` claim the two partner slots; after that, everyone else gets "This bot is private". A slot can't be taken over by another account.
- To pin access to exact accounts, set `ALLOWED_USERS` in Render to your Discord user IDs, comma-separated (right-click your name → Copy User ID). Then only those accounts can use it, `/iam` included.
- It only works in your server (`DISCORD_GUILD_ID`), never in direct messages.
- `/link` and `/export`, the two commands that hand out access or a full copy, reply only to you (ephemeral).

**Secrets**
- `DISCORD_TOKEN`, `ANTHROPIC_API_KEY` and the app key live only in Render's environment settings: not in the code, the repository or the chat.

## What you should do

1. **Use a private channel** for the bot, visible only to the two of you. Alerts and summaries show amounts.
2. **Turn on two-factor authentication** on Discord, Render and GitHub. Those accounts are the real keys to the data.
3. **Keep the GitHub repository private** (it is).
4. **Lock your phones.** A signed-in phone opens the app without asking again.
5. **Back up now and then** with `/export`. Treat that file like a bank statement.

## If something leaks

| What leaked | Do this |
|---|---|
| The personal link | Render → Environment: set `APP_KEY` to a new long random value and save (the service restarts). Run `/link` for the new link. Every device has to open the new link once. |
| The Discord bot token | Developer Portal → Bot → **Reset Token**, then paste the new one into Render's `DISCORD_TOKEN`. |
| The Anthropic key | Revoke it in the Anthropic Console and set a new one in Render. |
| Someone else claimed a slot | Set `ALLOWED_USERS` to your two Discord user IDs; their access ends at once. |

## Not covered

- The data file is not encrypted by the app itself. It sits on Render's disk, readable by your service and by anyone with access to your Render account.
- Anyone in the bot's channel can read what the bot posts there. Use a private channel.

## Supabase (optional)

With `SUPABASE_URL` and `SUPABASE_SECRET_KEY` set, the household file is also stored in your own Supabase project (table `surplus_store`, row-level security on with no policies, so only the secret key can read it). The key lives only in Render's environment. See [SUPABASE.md](SUPABASE.md).
