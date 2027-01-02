# CraftBot 24/7 — Dual-Bot Minecraft AFK Manager & Web Dashboard

[![CI](https://github.com/nilesh0199/MinecraftBot/actions/workflows/ci.yml/badge.svg)](https://github.com/nilesh0199/MinecraftBot/actions/workflows/ci.yml)
[![Minecraft Version](https://img.shields.io/badge/Minecraft-Java%201.8.8%20--%2026.1%20(Protocol%20775)-blue)](#minecraft-version-support)
[![Mineflayer](https://img.shields.io/badge/mineflayer-v4.39.1-brightgreen)](https://github.com/PrismarineJS/mineflayer)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)
[![Contributions Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](./CONTRIBUTING.md)

A self-hosted, headless Minecraft Java AFK bot platform with a mobile-first, Minecraft-themed web dashboard. Run two bots concurrently on a spare Android phone (Termux), local machine, Docker, or cloud host — keep farms loaded and close the browser anytime without disconnecting your bots.

---

## Features

- **Zero-Auth Instant Dashboard**: Opens straight into the controller UI with no login setup.
- **Dual-Bot Slots (`Slot 1` & `Slot 2`)**: Run two independent bots simultaneously, each with its own HUD, vitals, chat log, inventory, and automation toggles.
- **Mobile-First Organized UI**:
  - Constant sticky top bar on mobile (`< 768px`) with a **hamburger sidebar drawer** for switching bots, editing the authorized controller IGN (syncs instantly to HUD, live bots, Discord embeds, and `bot-slots.json`), and toggling sound FX.
  - **4 top section tabs** (`HUD`, `Controls`, `Chat`, `Items`) with scroll-to-top on switch, unread chat counters, and an always-visible **Health & Hunger** strip on every tab.
  - Full desktop layout (`>= 768px`) displays dual bot tabs in the header and all panels simultaneously (Live Chat + Inventory side-by-side at `xl:`).
  - Virtual-keyboard-aware chat sizing and zero horizontal scroll down to `360px` wide.
- **Dynamic Latest Version Support & Error Handling**:
  - Defaults to **Auto-Detect**, probing the server protocol before joining (`GET /api/versions` populates the dropdown straight from installed `mineflayer` / `minecraft-data`).
  - Supports **Minecraft Java `1.8.8` – `26.1`** (protocol `47` – `775`, including `1.21.11` and `26.1`).
  - Fails fast with clear, actionable messages instead of looping when a server runs an unsupported newer release (e.g. `26.2+`) or rejects offline logins (`online-mode=true`).
- **Two-Phase Adaptive Watchdog & Reconnect**:
  - Phase 1: 75s grace window during initial login and chunk generation.
  - Phase 2: 22s in-game keepalive heartbeat monitor with calibrated backoff retries (`8s → 15s → 20s → 30s → 45s`) and a live **Retry Now** button.
  - **Proactive 3-Hour RAM Cleanup**: Quietly disconnects, releases cached world/chunk objects (invoking GC when `--expose-gc` is enabled), and rejoins in 8 seconds to keep long-running Termux hosts lean. Configurable via `PROACTIVE_RECONNECT_HOURS` (`0` to disable).
  - Persists active slots in `server/data/bot-slots.json` so bots auto-resume after daemon restarts or `/health` checks.
- **Interactive 9×4 Inventory Manager**:
  - Click any slot on mobile (or hover on desktop) to view full item name (including custom anvil names), durability/health bar, enchantments, lore, stack size, repair cost, and food/saturation stats.
  - **Move / Swap** click-to-place slot picker, hotbar quick-move (`1`–`9`), exact-slot **Drop 1 / Half / All**, **Equip** (`hand`, `off-hand`, armor slots), **Eat**, **Use**, and **Share in Chat**, with inline toast feedback.
- **Smart Door & Gate Navigation**: While following a player (`!follow`), automatically opens wooden doors, trapdoors, and fence gates and closes them behind itself.
- **Groq AI Chat Companion (Optional)**: Fast Llama-powered responses in English, Hindi, and Hinglish when players use `!chat <message>` or mention `@<botname>` (requires `GROQ_API_KEY`).
- **Discord Webhook Alerts (Optional, Zero Extra RAM)**: One-way color-coded embeds with separate **Health** and **Hunger** fields for online, kicked/reconnecting (throttled), 10-min offline give-up, fatal version/online-mode/ban errors, low HP/food, death (with coords), `!transfer`, manual **Bye Bye** disconnect (with **Total Uptime** across 3h cleanups, including `phone.sh stop` and widget `STOP`), and throttled `@botname` mentions. Routine 3h RAM cleanups stay silent on Discord unless reconnecting is interrupted. Pings `@everyone` automatically on **urgent** alerts only (death, low HP, fatal errors, ban, offline timeout, low battery, overheat) — never on player chat mentions. Configure via `.env`.
- **Phone Battery & Overheating Discord Alerts (Optional, Termux)**: Reads `termux-battery-status` (from `termux-api` + the **Termux:API** app) every 3 minutes with ~0 MB extra RAM (auto-skips on PC/Docker/cloud). Pings `@everyone` if battery drops to **`<= 10%`** while unplugged or reaches **`>= 42°C`**, and sends a gentle non-urgent **unplug reminder** at **`>= 85%`** while charging so old batteries don't sit at 100% nonstop. All thresholds are configurable via `.env`.
- **Background UI Notification (Optional)**: Enable **Background Alert** in the mobile menu (or bell icon on desktop) to show a silent browser notification *only* while the dashboard tab is minimized in the background, so you can tap back in and disconnect cleanly (works on `http://127.0.0.1:3001` or HTTPS via Service Worker).
- **Native Android Home-Screen Widget (`4×2`, No WebView)**: Pure Kotlin + XML `RemoteViews` APK (~2.0 MB, **0% idle polling**). Tap to open a 15-second `LIVE` window, view color-coded slots (Green / Red / Yellow / Grey), and trigger 1-tap `STOP` or cold `START` (wakes Termux automatically via `RUN_COMMAND`).
- **Auto-Start & Recovery on Termux**: Lightweight `scripts/phone.sh` supervisor (~1 MB overhead, no PM2) restarts Node 5 seconds after any crash and auto-resumes active bots from `bot-slots.json`. Optional **`Termux:Boot`** script (`scripts/boot/start-craftbot.sh`) restarts CraftBot automatically after a phone reboot, and optional **`Termux:Widget`** shortcuts live in `scripts/shortcuts/`.
- **Bed Sleeping & Night-Skip**: `!sleep` walks to the nearest bed (24-block radius); `!nightskip` leaves for 60 seconds so players can sleep through the night, then rejoins automatically.
- **Browser-Only Bot Rename**: Click **✏️ Change** beside the bot username in the dashboard HUD to switch identities and auto-rejoin in 10 seconds. (In-game `!rename` / `!name` commands are intentionally disabled.)
- **Live Controller IGN Sync**: Edit the authorized in-game controller IGN from the mobile sidebar or desktop header to update both slots, HUD, live bots, Discord embeds, and `bot-slots.json` immediately (also persists in-game `!transfer`).
- **In-Game Sound FX & Live Chat**: Optional Minecraft-style sound cues, slash command shortcuts, chat history navigation, and unread chat badges on mobile tabs.

---

## Minecraft Version Support

CraftBot queries the installed `mineflayer` (`4.39.1`) and `minecraft-data` (`3.119.0`) libraries dynamically through `GET /api/versions`.

| Mode / Version | Behavior |
| :--- | :--- |
| **`Auto-Detect` (Recommended)** | Probes the server's advertised protocol (`5s` timeout). Matches to the latest tested `mineflayer` version when supported, falls back to native negotiation if status ping is blocked, and stops cleanly with a clear error if the server runs an unsupported newer release. |
| **`1.8.8` – `26.1`** | Explicitly targets any release listed in the dropdown (newest supported: **`26.1`**, Protocol `775`; `1.21.11`, Protocol `774`; back to `1.8.8`, Protocol `47`). |
| **`26.2+` / Future Snapshots** | Not yet supported by `mineflayer v4.39.1` / `minecraft-data v3.119.0`. CraftBot stops retrying immediately and reports the exact mismatch — update `mineflayer` when upstream support lands, or run ViaVersion on the server. |

To upgrade to newer upstream Minecraft support once released:
```bash
npm --prefix server install mineflayer@latest
npm --prefix server run build
```

### Error Handling Overview
- **Fatal (stops retrying immediately):** Unsupported Minecraft version/protocol, `online-mode=true` / session verification failure, permanent ban/kick/whitelist rejection.
- **Retryable (human-readable message + calibrated backoff):** DNS errors (`ENOTFOUND`, `EAI_AGAIN`), refused ports (`ECONNREFUSED`), timeouts (`ETIMEDOUT`), resets (`ECONNRESET`), and unreachable networks (`EHOSTUNREACH`, `ENETUNREACH`).
- **Auto-adaptation:** If a server kick message specifies a supported version (`1.x(.y)` or `26.x(.y)+`), CraftBot adapts automatically before reconnecting.

---

## In-Game Command Reference

| Command | Allowed Users | Description |
| :--- | :--- | :--- |
| `!help` | Public | Lists available in-game commands |
| `!joke` | Public | Tells a Minecraft joke in chat |
| `!sleep` / `!bed` | Public | Finds nearest bed (24 blocks), walks to it, and sleeps |
| `!wake` / `!wakeup` | Public | Wakes the bot up from bed |
| `!nightskip` / `!nap` | Public | Leaves for 60s so players can sleep, then auto-rejoins |
| `!chat <message>` | Public | Queries the Groq AI companion (alias: `!ask`) |
| `@{botname}` / `!hi` | Public | Greets the bot or chats with AI |
| `!follow` / `!come` | Public | Follows the calling player and navigates doors |
| `!stop` / `!halt` | Public | Stops pathfinding and stays in place |
| `!status` | Public | Reports HP, hunger, coords, dimension, and sleeping status |
| `!shutdown bot` | **Owner Only** | Safely & permanently shuts down the bot |
| `!transfer <Player>` | **Owner Only** | Transfers bot ownership to another player IGN |
| `!ai on` / `!ai off` | **Owner Only** | Enables or disables Groq AI chat companion |
| `!dropall` / `!toss` | **Owner Only** | Drops all inventory items at the bot's feet |
| `!eat` | **Owner Only** | Consumes food from inventory |
| `!attack` | **Owner Only** | Toggles mob farm auto-attack |

> **Note:** Changing the bot's username is **browser-only** via the **✏️ Change** button in the HUD (or when launching in the browser).

---

## Deployment & Running

### Option 1: 24/7 on Android / Termux (Low RAM, Screen Off)
Both `server/dist/` and `client/dist/` are committed prebuilt, so Termux ARM64 never needs to compile TypeScript or Vite (and does not need PM2):

1. Install **Termux** (`0.118.x` works great on **Android 10** — no Android 12+ Phantom Process Killer!). Use **F-Droid** or **GitHub Releases**, **never** the outdated Play Store build.
   * **Important (Same-Source Rule):** If you add **Termux:Widget**, download it from the **exact same source** as Termux (both from F-Droid, or both from GitHub Releases) so their signatures match.
2. In Android Settings (on MIUI / Redmi Note 8, Android 10):
   - **Settings → Apps → Manage apps → Termux → Battery saver → No restrictions**
   - **Settings → Apps → Manage apps → Termux → Autostart → ON**
   - Lock Termux in the **Recents** app switcher.
3. Install Node.js (**must be v22+**, required by `mineflayer@4.39.1`) and Git in Termux:
   ```bash
   pkg update -y && pkg upgrade -y
   pkg install -y nodejs-lts git
   node -v   # confirm v22 or newer (if older, run: pkg install -y nodejs)
   ```
4. Clone and install **only** lightweight server runtime dependencies (auto-prunes ~390 MB of unused Bedrock data):
   ```bash
   git clone https://github.com/nilesh0199/MinecraftBot.git
   cd MinecraftBot
   npm --prefix server install --omit=dev
   ```
5. Start the background supervisor (acquires `termux-wake-lock`, caps Node heap at 256 MB, caps logs at 1 MB, pauses UI broadcasts when no browser is connected):
   ```bash
   bash scripts/phone.sh start
   ```
6. Open the printed URL only when you need the dashboard:
   - On phone: `http://127.0.0.1:3001`
   - On laptop (same Wi-Fi): `http://<phone-ip>:3001`
7. Management commands:
   ```bash
   bash scripts/phone.sh status   # Check status, RAM, and UI URLs
   bash scripts/phone.sh logs     # View recent logs (-f to follow)
   bash scripts/phone.sh restart  # Restart daemon
   bash scripts/phone.sh stop     # Stop bot, send Discord Bye Bye & release wake lock
   ```
8. *(Optional — 0 MB RAM)* **Home-Screen Start / Stop Buttons (`Termux:Widget` — Android 10 / Termux 0.118.x)**:
   Install **Termux:Widget** from the **same source** as Termux (both F-Droid or both GitHub), then set up shortcuts:
   ```bash
   mkdir -p ~/.shortcuts ~/.shortcuts/tasks
   cp ~/MinecraftBot/scripts/shortcuts/CraftBot-Start.sh ~/.shortcuts/tasks/
   cp ~/MinecraftBot/scripts/shortcuts/CraftBot-Stop.sh ~/.shortcuts/tasks/
   cp ~/MinecraftBot/scripts/shortcuts/CraftBot-Status.sh ~/.shortcuts/
   chmod 700 ~/.shortcuts ~/.shortcuts/tasks
   chmod 700 ~/.shortcuts/CraftBot-Status.sh ~/.shortcuts/tasks/*.sh
   ```
   *(All shortcut scripts already use the absolute `#!/data/data/com.termux/files/usr/bin/bash` shebang required by Termux:Widget on Android 10. Placing `Start`/`Stop` inside `tasks/` runs them silently in the background without opening a terminal window!)*
   In **App info → Termux:Widget** (MIUI / Android 10): enable **Autostart**, set **Battery saver → No restrictions**, and under **Other permissions** enable **Display pop-up window** + **Display pop-up windows while running in the background**. Then add the **Termux:Widget** widget to your home screen.
9. *(Optional — Native Graphical Widget APK)* **CraftBot Dual Deck (`4×2` Android Widget, No WebView)**:
   - Built automatically via GitHub Actions ([`build-widget-apk.yml`](./.github/workflows/build-widget-apk.yml)) and published directly to the public [**`widget-latest` Release**](https://github.com/nilesh0199/MinecraftBot/releases/tag/widget-latest):
     - **Direct APK download (no login, no `.zip`):** [`CraftBot-DualDeck-Widget.apk`](https://github.com/nilesh0199/MinecraftBot/releases/download/widget-latest/CraftBot-DualDeck-Widget.apk) (~2.0 MB).
   - **Color legend:** Green = Online (`HP > 6`, `Food > 6`), Red = Action needed (`Dead (0 HP)` / Low HP / Low Food / Error / `Allow Termux` / `Check Termux` / `Open UI` / `Wait 4s`), Yellow = Loading / Joining / Night Skip / Waking Termux / Stopping, Grey = Offline or Daemon off.
   - **Battery design:** `updatePeriodMillis="0"` (**0% idle polling**). Tapping the widget refreshes immediately and opens a **15-second `LIVE` window** (polls every 2s), then freezes back at **`PAUSED · Tap`** and stops the service.
   - **1-tap controls:** `STOP` calls loopback-only `POST /api/widget/stop` (sends Discord **Bye Bye + Total Uptime**, keeps daemon alive). `START` restarts saved slots directly when the daemon is up, or wakes Termux via `RUN_COMMAND` and auto-starts the slot once `/api/widget/status` responds (requires `allow-external-apps=true` in `~/.termux/termux.properties`).
   - **One-time Termux + MIUI setup:**
     ```bash
     mkdir -p ~/.termux && touch ~/.termux/termux.properties
     grep -qE '^[[:space:]]*allow-external-apps[[:space:]]*=[[:space:]]*true' ~/.termux/termux.properties || printf '\nallow-external-apps=true\n' >> ~/.termux/termux.properties
     termux-reload-settings
     ```
     Open the **CraftBot Widget** app → tap **`1. Allow Termux RUN_COMMAND`** (if MIUI hides the dialog, run `adb shell pm grant com.craftbot.widget com.termux.permission.RUN_COMMAND` once from a PC). Enable **Autostart** and **Battery saver → No restrictions** for both `Termux` and `CraftBot Widget`, then add **CraftBot Dual Deck** from your home screen widgets menu.

10. *(Optional — Phone Battery & Overheat Discord Alerts)* **`Termux:API` Battery Monitor**:
    Install the **Termux:API** companion app from the **same source** as Termux (both F-Droid or both GitHub Releases), set **Battery saver → No restrictions** for it, then install the CLI helper:
    ```bash
    pkg install -y termux-api
    termux-battery-status   # confirm it prints battery JSON
    bash scripts/phone.sh restart
    ```
    With `DISCORD_WEBHOOK_URL` set in `.env`, CraftBot checks battery every 3 minutes and sends:
    - **`<= 10%` while unplugged:** urgent `@everyone` reminder to plug in (repeats every 10m until plugged in)
    - **`>= 85%` while charging:** gentle unplug reminder (repeats every 30m; protects old batteries from sitting at 100%)
    - **`>= 42°C`:** urgent `@everyone` overheating warning (repeats every 20m)
    *(Customize thresholds in `.env` — auto-skipped cleanly on PC/Docker/cloud.)*
11. *(Optional — Auto-Start After Phone Reboot)* **`Termux:Boot`**:
    Install **Termux:Boot** from the **same source** as Termux, open it **once**, set **Autostart: ON** & **Battery saver: No restrictions**, then copy the boot script:
    ```bash
    mkdir -p ~/.termux/boot
    cp ~/MinecraftBot/scripts/boot/start-craftbot.sh ~/.termux/boot/
    chmod 700 ~/.termux/boot/start-craftbot.sh
    ```
    After any reboot, Termux acquires a wake lock, waits 12s for Wi-Fi, and runs `scripts/phone.sh start` automatically.

> **Old/Weak Battery Safety:** With screen off on Airplane Mode + Wi-Fi only, an old phone typically lasts **5–7 hours** per charge — so charging occasionally is safer than leaving it pinned at 100% nonstop. Keep the phone ventilated (case off), brightness at minimum, and check occasionally for heat or swelling.

---

### Option 2: Local Development (Windows / macOS / Linux)
```bash
git clone https://github.com/nilesh0199/MinecraftBot.git
cd MinecraftBot

# Copy optional environment config
cp .env.example .env

# Install & build server and client
npm run build

# Start on http://localhost:3001
npm start
```

For hot-reloading UI development, run `npm start` in one terminal and `npm --prefix client run dev` in another.

---

### Option 3: Docker
```bash
docker compose up --build -d
```

---

### Option 4: Cloud Hosting (Render / VPS)
See [**DEPLOY_RENDER.md**](./DEPLOY_RENDER.md) for Render + UptimeRobot setup.

> **Aternos Note:** Free cloud datacenter IPs (like Render) may be firewall-blocked by Aternos. For Aternos servers, hosting on a residential connection (your home PC or Termux phone) and connecting via the **DynIP** (`.aternos.host`) is much more reliable.

---

## Configuration (`.env`)
Copy [`.env.example`](./.env.example) to `.env` and adjust as needed:

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `PORT` | `3001` (Win/Termux), `80` (Linux) | HTTP & WebSocket server port |
| `GROQ_API_KEY` | *(empty)* | Optional Groq API key for AI chat |
| `ALLOWED_ORIGINS` | *(empty)* | Comma-separated CORS origin allowlist |
| `ALLOW_LOCAL_SERVERS` | `false` | Set `true` only to allow connecting to `127.0.0.1` / LAN MC servers |
| `WATCHDOG_MAX_RSS_MB` | `420` (Termux), `550` (other) | Memory watchdog RSS limit (MB) |
| `WATCHDOG_MAX_HEAP_MB` | `320` (Termux), `450` (other) | Memory watchdog heap limit (MB) |
| `PROACTIVE_RECONNECT_HOURS` | `3` | Scheduled RAM-cleanup reconnect interval in hours (`0` to disable) |
| `DISCORD_WEBHOOK_URL` | *(empty)* | Optional Discord webhook URL for one-way status/error/death/battery alerts (keep secret in `.env`; pings `@everyone` on urgent alerts) |
| `DISCORD_RELAY_MENTIONS` | `true` | Set `false` to disable forwarding in-game `@botname` mentions to Discord |
| `BATTERY_ALERT_ENABLED` | `true` | Optional Termux battery monitor (auto-skipped on PC/Docker/cloud; set `false` to disable) |
| `BATTERY_LOW_PERCENT` | `10` | Urgent `@everyone` Discord reminder when unplugged & `<=` this % (range `5`–`50`) |
| `BATTERY_HIGH_PERCENT` | `85` | Non-urgent unplug reminder when plugged in & `>=` this % (`0` disables, range `50`–`100`) |
| `BATTERY_MAX_TEMP_C` | `42` | Urgent `@everyone` overheating warning at `>=` this °C (`0` disables, range `30`–`65`) |
| `BATTERY_CHECK_INTERVAL_MIN` | `3` | Battery polling interval in minutes (range `1`–`30`) |

---

## REST API & Socket Overview
- `GET /health` — Health check (also verifies/revives active bot slots; includes `battery` snapshot when running on Termux with `termux-api`).
- `GET /api/widget/status` — Slim color-coded Dual-Bot status snapshot (`online` / `action` / `loading` / `offline`).
- `POST /api/widget/stop` — Loopback-only clean stop (sends Discord **Bye Bye + Total Uptime**).
- `POST /api/widget/start` — Loopback-only restart of a slot's saved config.
- `GET /api/versions` — Installed `mineflayer` / `minecraft-data` version metadata & supported Java releases.
- `GET /api/test-connect?host=<host>&port=<port>` — Quick 6s TCP connectivity probe (SSRF-validated).
- Socket.IO `update-owner` — Updates the authorized controller IGN across live bots, `bot-slots.json`, Discord embeds, and all connected HUD tabs (`owner-updated`).

---

## Security & Tests
Built-in protections include SSRF filtering (blocks loopback, RFC1918 private ranges, cloud metadata IPs, and sensitive ports by default), chat/packet sanitization, inventory slot validation, action allowlists, rate limiting, and a memory watchdog.

Run the security audit suite anytime:
```bash
npm run test:security
```

---

## Open Source & Contributing
CraftBot 24/7 is open source and welcomes contributions from everyone!

- Read [**CONTRIBUTING.md**](./CONTRIBUTING.md) for setup, commit style, and PR guidelines.
- Follow our [**Code of Conduct**](./CODE_OF_CONDUCT.md).
- Report bugs or propose features via [GitHub Issues](https://github.com/nilesh0199/MinecraftBot/issues).
- Report security issues privately using [**SECURITY.md**](./SECURITY.md).

## Credits & License
- Built with [Mineflayer](https://github.com/PrismarineJS/mineflayer), [React](https://react.dev/), [Tailwind CSS](https://tailwindcss.com/), and [Socket.IO](https://socket.io/).
- Licensed under the [**MIT License**](./LICENSE).
