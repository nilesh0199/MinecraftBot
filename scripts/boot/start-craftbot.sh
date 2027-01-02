#!/data/data/com.termux/files/usr/bin/bash
# Termux:Boot auto-start script for CraftBot 24/7
# Copy to ~/.termux/boot/start-craftbot.sh and chmod 700.
# Requires Termux:Boot installed from the SAME source as Termux (F-Droid or GitHub).

export PATH="/data/data/com.termux/files/usr/bin:$PATH"

if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock 2>/dev/null || true
fi

# Give Android Wi-Fi a few seconds to connect after reboot
sleep 12

APP_DIR="$HOME/MinecraftBot"
if [ -f "$APP_DIR/scripts/phone.sh" ]; then
  bash "$APP_DIR/scripts/phone.sh" start
fi
