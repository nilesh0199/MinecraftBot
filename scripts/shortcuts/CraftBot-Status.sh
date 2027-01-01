#!/usr/bin/env bash
# Termux:Widget home-screen shortcut to check CraftBot status, RAM usage, and dashboard URLs.
set -u
APP_DIR="${CRAFTBOT_DIR:-$HOME/MinecraftBot}"
bash "$APP_DIR/scripts/phone.sh" status
echo ""
read -r -p "Press Enter to close..." _
