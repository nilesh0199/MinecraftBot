#!/data/data/com.termux/files/usr/bin/bash
# Termux:Widget home-screen shortcut to cleanly stop CraftBot (sends Discord Bye Bye + total uptime).
set -u
export PATH="/data/data/com.termux/files/usr/bin:${PATH:-}"
APP_DIR="${CRAFTBOT_DIR:-$HOME/MinecraftBot}"
/data/data/com.termux/files/usr/bin/bash "$APP_DIR/scripts/phone.sh" stop
sleep 3
