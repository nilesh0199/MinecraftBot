#!/usr/bin/env bash
# Lightweight 24/7 background launcher for Android / Termux (e.g. Redmi Note 8)
# Uses ~1 MB overhead instead of PM2 (~50 MB) and skips UI broadcasting when browser is closed.

set -u

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
RUN_DIR="$APP_DIR/.phone-runtime"
SUP_PID_FILE="$RUN_DIR/supervisor.pid"
NODE_PID_FILE="$RUN_DIR/node.pid"
STOP_FLAG="$RUN_DIR/stopping"
LOG_FILE="$RUN_DIR/craftbot.log"
MAX_LOG_BYTES=1048576 # 1 MB cap so phone storage never fills up

export PORT="${PORT:-3001}"
export NODE_ENV="production"
export WATCHDOG_MAX_RSS_MB="${WATCHDOG_MAX_RSS_MB:-420}"
export WATCHDOG_MAX_HEAP_MB="${WATCHDOG_MAX_HEAP_MB:-320}"

mkdir -p "$RUN_DIR"

is_running() {
  local pid_file="$1"
  if [ -f "$pid_file" ]; then
    local pid
    pid="$(cat "$pid_file" 2>/dev/null || true)"
    if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
      return 0
    fi
  fi
  return 1
}

rotate_log_if_needed() {
  if [ -f "$LOG_FILE" ]; then
    local size
    size="$(wc -c < "$LOG_FILE" 2>/dev/null | tr -d ' ')"
    if [ -n "$size" ] && [ "$size" -gt "$MAX_LOG_BYTES" ] 2>/dev/null; then
      tail -c 262144 "$LOG_FILE" > "$LOG_FILE.tmp" 2>/dev/null && mv "$LOG_FILE.tmp" "$LOG_FILE"
    fi
  fi
}

print_urls() {
  echo "  On this phone:  http://127.0.0.1:$PORT"
  if [ -f "$LOG_FILE" ]; then
    local lan_lines
    lan_lines="$(awk '/Daemon Running!/{buf=""} /On local Wi-Fi:/{buf=buf $0 "\n"} END{printf "%s", buf}' "$LOG_FILE" 2>/dev/null || true)"
    if [ -n "$lan_lines" ]; then
      printf '%s\n' "$lan_lines" | sed 's/^ */  /'
    fi
  fi
}

cmd_supervise() {
  # Internal loop run detached by `start`
  cd "$APP_DIR" || exit 1
  trap 'rm -f "$NODE_PID_FILE" "$SUP_PID_FILE"; exit 0' EXIT INT TERM

  while [ ! -f "$STOP_FLAG" ]; do
    rotate_log_if_needed
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] [phone.sh] Starting CraftBot on port $PORT..." >> "$LOG_FILE"
    node --max-old-space-size=256 --expose-gc index.js >> "$LOG_FILE" 2>&1 &
    child_pid=$!
    echo "$child_pid" > "$NODE_PID_FILE"
    wait "$child_pid"
    exit_code=$?
    rm -f "$NODE_PID_FILE"

    if [ -f "$STOP_FLAG" ]; then
      echo "[$(date '+%Y-%m-%d %H:%M:%S')] [phone.sh] Stopped cleanly." >> "$LOG_FILE"
      break
    fi

    echo "[$(date '+%Y-%m-%d %H:%M:%S')] [phone.sh] Process exited (code $exit_code). Restarting in 5s..." >> "$LOG_FILE"
    sleep 5
  done
}

cmd_start() {
  if ! command -v node >/dev/null 2>&1; then
    echo "Error: Node.js is not installed. Run: pkg install -y nodejs-lts"
    exit 1
  fi

  local node_major
  node_major="$(node -p "parseInt(process.versions.node.split('.')[0], 10)" 2>/dev/null || echo 0)"
  if [ "$node_major" -lt 22 ] 2>/dev/null; then
    echo "Warning: Node.js $(node -v) detected, but mineflayer 4.39+ requires Node >= 22."
    echo "Run: pkg update -y && pkg upgrade -y && pkg install -y nodejs"
  fi

  if [ ! -d "$APP_DIR/server/node_modules" ]; then
    echo "Error: server/node_modules is missing."
    echo "Run: npm --prefix server install --omit=dev"
    exit 1
  fi

  if [ ! -f "$APP_DIR/server/dist/index.js" ]; then
    echo "Error: server/dist/index.js is missing. Run: npm --prefix server run build"
    exit 1
  fi

  if is_running "$SUP_PID_FILE" || is_running "$NODE_PID_FILE"; then
    echo "CraftBot is already running!"
    cmd_status
    exit 0
  fi

  rm -f "$STOP_FLAG" "$SUP_PID_FILE" "$NODE_PID_FILE"
  rotate_log_if_needed

  if command -v termux-wake-lock >/dev/null 2>&1; then
    termux-wake-lock 2>/dev/null || true
    echo "Wake lock acquired (keeps CPU running with screen off)."
  fi

  local start_line=0
  if [ -f "$LOG_FILE" ]; then
    start_line="$(wc -l < "$LOG_FILE" 2>/dev/null | tr -d ' ')"
    start_line="${start_line:-0}"
  fi

  nohup bash "$0" __supervise >/dev/null 2>&1 < /dev/null &
  echo $! > "$SUP_PID_FILE"

  # Wait up to 20s for Node to print the startup banner & Wi-Fi URL on slower phones
  local waited=0
  while [ "$waited" -lt 20 ]; do
    sleep 1
    waited=$((waited + 1))
    if ! is_running "$SUP_PID_FILE"; then
      break
    fi
    if tail -n +"$((start_line + 1))" "$LOG_FILE" 2>/dev/null | grep -q "Daemon Running!"; then
      break
    fi
  done

  if is_running "$SUP_PID_FILE"; then
    echo "CraftBot started in background!"
    print_urls
    echo ""
    echo "  Open the URL above when you need the dashboard, then close the browser."
    echo "  The bot stays running 24/7 in the background (even with screen off)."
    echo ""
    echo "  Useful commands:"
    echo "    bash scripts/phone.sh status   # Check if running"
    echo "    bash scripts/phone.sh logs     # View recent logs"
    echo "    bash scripts/phone.sh stop     # Stop bot & release wake lock"
  else
    echo "Failed to start CraftBot. Recent logs:"
    tail -n 30 "$LOG_FILE" 2>/dev/null || true
    exit 1
  fi
}

cmd_stop() {
  touch "$STOP_FLAG"

  if is_running "$NODE_PID_FILE"; then
    local npid
    npid="$(cat "$NODE_PID_FILE")"
    echo "Stopping CraftBot (PID $npid)..."
    kill -TERM "$npid" 2>/dev/null || true
    local waited=0
    while kill -0 "$npid" 2>/dev/null && [ "$waited" -lt 6 ]; do
      sleep 1
      waited=$((waited + 1))
    done
    if kill -0 "$npid" 2>/dev/null; then
      kill -KILL "$npid" 2>/dev/null || true
    fi
  fi

  if is_running "$SUP_PID_FILE"; then
    local spid
    spid="$(cat "$SUP_PID_FILE")"
    kill -TERM "$spid" 2>/dev/null || true
    sleep 1
    kill -KILL "$spid" 2>/dev/null || true
  fi

  rm -f "$SUP_PID_FILE" "$NODE_PID_FILE" "$STOP_FLAG"

  if command -v termux-wake-unlock >/dev/null 2>&1; then
    termux-wake-unlock 2>/dev/null || true
    echo "Wake lock released."
  fi

  echo "CraftBot stopped."
}

cmd_status() {
  if is_running "$NODE_PID_FILE"; then
    local npid
    npid="$(cat "$NODE_PID_FILE")"
    echo "Status: RUNNING (Node PID $npid)"
    if command -v ps >/dev/null 2>&1; then
      local rss_kb
      rss_kb="$(ps -o rss= -p "$npid" 2>/dev/null | tr -d ' ' || true)"
      if [ -n "$rss_kb" ] && [ "$rss_kb" -gt 0 ] 2>/dev/null; then
        echo "Memory: $((rss_kb / 1024)) MB RSS"
      fi
    fi
    print_urls
  elif is_running "$SUP_PID_FILE"; then
    echo "Status: RESTARTING (supervisor active)"
  else
    echo "Status: STOPPED"
  fi
}

cmd_logs() {
  if [ ! -f "$LOG_FILE" ]; then
    echo "No log file yet at $LOG_FILE"
    exit 0
  fi
  if [ "${1:-}" = "-f" ]; then
    tail -n 40 -f "$LOG_FILE"
  else
    tail -n 40 "$LOG_FILE"
  fi
}

case "${1:-start}" in
  start)
    cmd_start
    ;;
  stop)
    cmd_stop
    ;;
  restart)
    cmd_stop
    sleep 1
    cmd_start
    ;;
  status)
    cmd_status
    ;;
  logs)
    cmd_logs "${2:-}"
    ;;
  url|urls)
    print_urls
    ;;
  __supervise)
    cmd_supervise
    ;;
  *)
    echo "Usage: bash scripts/phone.sh {start|stop|restart|status|logs [-f]|url}"
    exit 1
    ;;
esac
