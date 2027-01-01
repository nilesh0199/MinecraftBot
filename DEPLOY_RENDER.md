# CraftBot 24/7 — Render & UptimeRobot Deployment Guide

Deploy CraftBot 24/7 on **Render.com** (Free Tier) and keep it running with **UptimeRobot**, or use a residential host (local PC / Android Termux) for servers that block datacenter IPs.

> **Aternos Note:** Free cloud datacenter IPs (including Render) are often blocked or rate-limited by Aternos firewalls. If you connect to Aternos, running CraftBot on your home PC or spare Android phone via Termux (see [README.md](./README.md#option-1-247-on-android--termux-low-ram-screen-off)) is far more reliable.

---

## Quick 3-Step Setup

### Step 1: Deploy on Render.com (2 minutes)
1. Go to [Render Dashboard](https://dashboard.render.com/) and click **New +** → **Web Service**.
2. Select **Public Git repository** and paste:
   ```
   https://github.com/nilesh0199/MinecraftBot.git
   ```
3. Configure settings (or let `render.yaml` configure them automatically):
   - **Name**: `craftbot-24-7`
   - **Region**: Oregon or Frankfurt
   - **Branch**: `main`
   - **Runtime**: `Node`
   - **Build Command**: `npm run build`
   - **Start Command**: `npm start`
   - **Plan**: `Free`
4. Under **Health Check Path**, enter `/health`.
5. *(Optional)* Add Environment Variables from [`.env.example`](./.env.example):
   - `GROQ_API_KEY` from [console.groq.com](https://console.groq.com/keys) for AI in-game chat.
   - `DISCORD_WEBHOOK_URL` for one-way Discord status/error/death/Bye Bye alerts (pings `@everyone` on urgent alerts).
   - `DISCORD_RELAY_MENTIONS` (`true` by default; `false` disables forwarding `@botname` chat mentions).
   - `PROACTIVE_RECONNECT_HOURS` (`3` by default; `0` disables silent scheduled RAM-cleanup reconnects).
6. Click **Deploy Web Service**.

---

### Step 2: Keep-Alive & Auto-Revive with UptimeRobot (Free)
Render's free tier spins down after 15 minutes of inactivity. Pinging `/health` every 5 minutes keeps it awake and checks both bot slots:

1. Sign up at [UptimeRobot.com](https://uptimerobot.com).
2. Click **+ Add New Monitor**:
   - **Monitor Type**: `HTTP(s)`
   - **Friendly Name**: `CraftBot Dual-Bot Keep-Alive`
   - **URL (or IP)**: `https://<YOUR-RENDER-SUBDOMAIN>.onrender.com/health`
   - **Monitoring Interval**: `Every 5 minutes`
3. Click **Create Monitor**.

---

### Step 3: Optional Groq AI Key
1. Open [Groq Cloud Console](https://console.groq.com/keys) and create a free API key (`gsk_...`).
2. Add `GROQ_API_KEY = gsk_...` under Render → **Environment**.
3. Once redeployed, players can use `!chat <message>` or mention `@<botname>` in Minecraft chat.

---

## In-Game Commands Reference

| Command | Permission | Description |
| :--- | :--- | :--- |
| `!help` | Public | Lists all available in-game commands |
| `!joke` | Public | Tells a Minecraft joke in chat |
| `!sleep` / `!bed` | Public | Scans for nearest bed (24 blocks), walks to it, and sleeps |
| `!wake` / `!wakeup` | Public | Wakes the bot up from bed |
| `!nightskip` / `!nap` | Public | Disconnects for 60s so players can sleep, then auto-rejoins |
| `!chat <message>` | Public | Queries the Groq AI Companion (alias: `!ask`) |
| `@{bot}` / `!hi` | Public | Greets the bot or chats with AI |
| `!follow` / `!come` | Public | Follows the player calling the bot |
| `!stop` / `!halt` | Public | Stops following and stays in place |
| `!status` | Public | Reports bot health, hunger, coordinates, and bed status |
| `!shutdown bot` | **Owner Only** | Safely & permanently shuts down the bot |
| `!transfer <Player>` | **Owner Only** | Transfers bot ownership to another player IGN |
| `!ai on` / `!ai off` | **Owner Only** | Enables or disables Groq AI chat companion |
| `!dropall` / `!toss` | **Owner Only** | Drops all inventory items at the bot's feet |
| `!eat` | **Owner Only** | Consumes food from inventory |
| `!attack` | **Owner Only** | Toggles mob farm auto-attack |

> Username renaming is browser-only via the **✏️ Change** button in the HUD.
