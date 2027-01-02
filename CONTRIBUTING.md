# Contributing to CraftBot 24/7

Thank you for your interest in contributing to CraftBot 24/7! Contributions of all kinds — bug fixes, new features, docs improvements, mobile UI polish, and Minecraft version updates — are welcome.

## Getting Started

### Prerequisites
- **Node.js** 22+ (required by `mineflayer@4.39.1` and matched in CI)
- **npm** 10+
- **Git**

### Local Development Setup
```bash
git clone https://github.com/nilesh0199/MinecraftBot.git
cd MinecraftBot

# Install server and client dependencies
npm --prefix server install
npm --prefix client install

# Build both server and client
npm --prefix server run build
npm --prefix client run build

# Start the daemon + dashboard on http://localhost:3001
npm start
```

For frontend development with hot reload, run the server in one terminal and `npm --prefix client run dev` in another.

> **Note for Termux / Android ARM64 support:** This repo commits prebuilt `server/dist/` and `client/dist/` artifacts so low-RAM Android devices do not need to compile `typescript` or Vite. If you edit `server/src/` or `client/src/`, rebuild the matching bundle and commit the updated `dist/` output alongside your source changes.

## Project Structure
```
├── index.js                  # Entry point (picks PORT 3001 on Windows/Termux, 80 on Linux)
├── scripts/
│   ├── phone.sh              # Zero-dependency Termux 24/7 supervisor
│   ├── boot/                 # Termux:Boot auto-start script after phone reboot
│   └── shortcuts/            # Termux:Widget home-screen shortcut scripts
├── android-widget/           # Native Kotlin RemoteViews Dual-Bot Control Deck APK (no WebView)
├── .github/workflows/        # CI (ci.yml) and APK release build (build-widget-apk.yml)
├── server/
│   ├── src/
│   │   ├── index.ts          # Express + Socket.IO gateway (/health, /api/versions, /api/widget/*)
│   │   ├── bot/
│   │   │   ├── BotInstance.ts   # Mineflayer bot lifecycle, commands, inventory, reconnect logic
│   │   │   ├── BotManager.ts    # Dual-slot manager, widget status API & persistence (bot-slots.json)
│   │   │   └── versionUtils.ts  # Dynamic version registry, auto-detect probe, error classifier
│   │   ├── notifications/
│   │   │   ├── DiscordNotifier.ts  # Zero-dependency Discord webhook embeds
│   │   │   └── BatteryMonitor.ts   # Optional Termux battery & overheat Discord monitor
│   │   ├── ai/GroqChatService.ts
│   │   ├── security/validator.ts
│   │   ├── security/watchdog.ts
│   │   └── storage/slotStorage.ts
│   ├── tests/security-audit.ts
│   └── dist/                 # Committed compiled JS output
└── client/
    ├── src/
    │   ├── App.tsx
    │   ├── utils/            # storage, audio, minecraftItems, backgroundNotification
    │   └── components/
    │       └── dashboard/    # Dashboard, HUD, ControlPanel, LiveChat, InventoryView, BotLauncher
    ├── public/               # Service worker (sw.js)
    └── dist/                 # Committed production bundle
```

## Updating Minecraft Version Support
CraftBot pulls its supported version list dynamically from the installed `mineflayer` and `minecraft-data` packages via `/api/versions`:
```bash
npm --prefix server install mineflayer@latest
npm --prefix server run build
```
Always test that `server/src/bot/versionUtils.ts` classifies unsupported future versions cleanly (`fatal: true` instead of retrying forever).

## Checks to Run Before Opening a PR
```bash
# 1. Server TypeScript build
npm --prefix server run build

# 2. Client TypeScript + Vite build
npm --prefix client run build

# 3. Security audit suite
npm run test:security

# 4. If modifying shell scripts (must keep LF line endings)
bash -n scripts/phone.sh scripts/boot/start-craftbot.sh scripts/shortcuts/*.sh
```

> If modifying `android-widget/`, pushing to `main` triggers `.github/workflows/build-widget-apk.yml`, which compiles the APK (JDK 17, Gradle 8.7) and updates the `widget-latest` GitHub Release.

## Pull Request Guidelines
1. Fork the repository and create a branch from `main` (e.g., `feat/my-feature` or `fix/reconnect-bug`).
2. Keep pull requests focused — one feature or bug fix per PR.
3. Follow the existing TypeScript / React / Tailwind conventions.
4. For UI changes, verify both **mobile (`360px` / `393px`)** and **desktop (`1280px`)** layouts have zero horizontal overflow.
5. Do **not** commit `.env` files, API keys, `node_modules/`, or `server/data/bot-slots.json`.
6. Use clear commit messages (e.g., `feat(ui): ...`, `fix(bot): ...`, `docs: ...`).

## Reporting Issues & Security
- **Bugs & Feature Requests:** Open an issue using the GitHub issue templates.
- **Security Vulnerabilities:** Please see [SECURITY.md](./SECURITY.md) — do not open public issues for security vulnerabilities.

## Code of Conduct
By participating in this project, you agree to abide by the [Code of Conduct](./CODE_OF_CONDUCT.md).
