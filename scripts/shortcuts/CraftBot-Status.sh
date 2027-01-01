#!/data/data/com.termux/files/usr/bin/bash
# Termux:Widget home-screen shortcut to check CraftBot status, RAM usage, and dashboard URLs.
set -u
export PATH="/data/data/com.termux/files/usr/bin:${PATH:-}"
APP_DIR="${CRAFTBOT_DIR:-$HOME/MinecraftBot}"
/data/data/com.termux/files/usr/bin/bash "$APP_DIR/scripts/phone.sh" status
echo ""
read -r -p "Press Enter to close..." _
