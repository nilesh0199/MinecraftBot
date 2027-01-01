#!/data/data/com.termux/files/usr/bin/bash
# Termux:Widget home-screen shortcut to start CraftBot 24/7 in the background.
# Uses absolute Termux bash path so Termux 0.118.x + Termux:Widget run cleanly on Android 10.
set -u
export PATH="/data/data/com.termux/files/usr/bin:${PATH:-}"
APP_DIR="${CRAFTBOT_DIR:-$HOME/MinecraftBot}"
/data/data/com.termux/files/usr/bin/bash "$APP_DIR/scripts/phone.sh" start
echo ""
echo "Open http://127.0.0.1:3001 in your browser to manage bots."
sleep 3
