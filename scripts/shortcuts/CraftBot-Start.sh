#!/usr/bin/env bash
# Termux:Widget home-screen shortcut to start CraftBot 24/7 in the background.
set -u
APP_DIR="${CRAFTBOT_DIR:-$HOME/MinecraftBot}"
bash "$APP_DIR/scripts/phone.sh" start
echo ""
echo "Open http://127.0.0.1:3001 in your browser to manage bots."
sleep 3
