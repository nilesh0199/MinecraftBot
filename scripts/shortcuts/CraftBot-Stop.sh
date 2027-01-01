#!/usr/bin/env bash
# Termux:Widget home-screen shortcut to cleanly stop CraftBot (sends Discord Bye Bye + total uptime).
set -u
APP_DIR="${CRAFTBOT_DIR:-$HOME/MinecraftBot}"
bash "$APP_DIR/scripts/phone.sh" stop
sleep 3
