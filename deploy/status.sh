#!/bin/zsh
# Checks that Postgres, Email Triage's two services, Gmail sync, the local model, Tailscale's HTTPS
# address and backups are all working.
set -o pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
LABELS="${LABEL_PREFIX:-com.emailtriage}"
LOGS="$HOME/Library/Logs/EmailTriage"
PG_BIN="${PG_BIN:-/opt/homebrew/opt/postgresql@17/bin}"
setting() { grep -E "^$1=" "$REPO/.env" 2>/dev/null | cut -d= -f2-; }
PORT="${API_PORT:-$(setting API_PORT)}"
PORT="${PORT:-4740}"  # The app's own default when .env sets none.
DB="${DATABASE_URL:-$(setting DATABASE_URL)}"
PUBLIC_URL="${PUBLIC_URL:-$(setting PUBLIC_URL)}"
problems=0

check() {
  if eval "$2" >/dev/null 2>&1; then
    echo "OK    $1"
  else
    echo "FAIL  $1"
    problems=$((problems + 1))
  fi
}

check "Postgres is running" "$PG_BIN/pg_isready -q"
check "The web app's service is loaded" "launchctl print gui/$(id -u)/$LABELS.server"
check "The worker's service is loaded" "launchctl print gui/$(id -u)/$LABELS.worker"
check "The updater is installed, for Settings' Update button" "launchctl print gui/$(id -u)/$LABELS.updater"
check "Email Triage answers on port $PORT" "curl -fsS http://127.0.0.1:$PORT/api/hello"

if [[ -z "$PUBLIC_URL" ]]; then
  echo "FAIL  PUBLIC_URL isn't set in .env, so requests through Tailscale are refused"
  problems=$((problems + 1))
fi

# Gmail sync, from where the worker records it. Shows the problem's own message if there is one.
if [[ -n "$DB" ]]; then
  sync="$("$PG_BIN/psql" -qAt "$DB" -c "select coalesce(problem_message, ''), coalesce(extract(epoch from now() - last_synced_at)::int, -1) from sync_state" 2>/dev/null)"
  problem="${sync%|*}"
  age="${sync##*|}"
  if [[ -z "$sync" ]]; then
    echo "FAIL  Gmail hasn't synced yet. See the worker's log: $LOGS/$LABELS.worker.log"
    problems=$((problems + 1))
  elif [[ -n "$problem" ]]; then
    echo "FAIL  Gmail sync: $problem"
    problems=$((problems + 1))
  elif (( age < 0 || age > 300 )); then
    echo "FAIL  Gmail last synced more than 5 minutes ago. See $LOGS/$LABELS.worker.log"
    problems=$((problems + 1))
  else
    echo "OK    Gmail synced ${age}s ago"
  fi
fi

# The local model: Ollama answering on this Mac only, with cloud features off and the chosen model
# downloaded, and how sorting is going.
OLLAMA="${OLLAMA_URL:-$(setting OLLAMA_URL)}"
OLLAMA="${OLLAMA:-http://127.0.0.1:11434}"
if curl -fsS "$OLLAMA/api/version" >/dev/null 2>&1; then
  echo "OK    Ollama answers at $OLLAMA"
  ollama_port="${${OLLAMA##*:}%/}"
  if lsof -nP -iTCP:"$ollama_port" -sTCP:LISTEN 2>/dev/null | awk 'NR > 1 { print $9 }' |
    grep -qvE '^(127\.0\.0\.1|\[::1\]):'; then
    echo "FAIL  Ollama can be reached from other devices. Unset OLLAMA_HOST and restart it."
    problems=$((problems + 1))
  else
    echo "OK    Ollama listens only on this Mac"
  fi
  model=""
  [[ -n "$DB" ]] && model="$("$PG_BIN/psql" -qAt "$DB" -c "select value from settings where key = 'model'" 2>/dev/null)"
  model="${model:-qwen3.6:35b}"
  [[ "${model##*/}" == *:* ]] || model="$model:latest"
  check "The model $model is downloaded" "curl -fsS $OLLAMA/api/tags | grep -qF '\"name\":\"$model\"'"
else
  echo "FAIL  Ollama doesn't answer at $OLLAMA. Start it: brew services start ollama"
  problems=$((problems + 1))
fi
if grep -qE '"disable_ollama_cloud" *: *true' "$HOME/.ollama/server.json" 2>/dev/null; then
  echo "OK    Ollama's cloud features are off"
else
  echo "WARN  Ollama's cloud features are on. The app never uses cloud models, but see docs/self-hosting.md to turn them off."
fi
if [[ -n "$DB" ]]; then
  sorting="$("$PG_BIN/psql" -qAt "$DB" -c "select coalesce((select model_problem_message from sync_state), ''), (select count(*) from messages where classify_status = 'pending' and in_inbox)" 2>/dev/null)"
  if [[ -n "${sorting%|*}" ]]; then
    echo "FAIL  Sorting: ${sorting%|*}"
    problems=$((problems + 1))
  elif [[ -n "$sorting" ]]; then
    echo "OK    Sorting with the local model (${sorting##*|} waiting)"
  fi
fi

# Tailscale's command line tool, from Homebrew or inside the app.
TAILSCALE="$(command -v tailscale || echo /Applications/Tailscale.app/Contents/MacOS/Tailscale)"
if [[ -x "$TAILSCALE" ]]; then
  check "Tailscale is serving port $PORT over HTTPS" "$TAILSCALE serve status --json | grep -q 127.0.0.1:$PORT"
else
  echo "SKIP  Tailscale's command line tool wasn't found"
fi

for label in "$LABELS.server" "$LABELS.worker"; do
  [[ -f "$LOGS/$label.log" ]] && echo "      Log: $LOGS/$label.log ($(du -h "$LOGS/$label.log" | cut -f1))"
done

# Backups: each folder's newest backup, failing if one is missing or more than 36 hours old.
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
if [[ -f "$REPO/server/dist/backup-cli.js" && -s "$NVM_DIR/nvm.sh" ]]; then
  source "$NVM_DIR/nvm.sh"
  (cd "$REPO" && nvm use >/dev/null && node server/dist/backup-cli.js status) || problems=$((problems + 1))
fi

if (( problems > 0 )); then
  echo "$problems problem(s). See docs/self-hosting.md, Troubleshooting."
  exit 1
fi
echo "Everything is running."
