#!/bin/zsh
# Runs Email Triage against a fake Gmail full of made-up Acme mail, on its own database, so you
# can try everything without a Google account and real mail never mixes in. Run it from the repo.
# Ports: the fake Gmail on 4841, the fake Ollama on 4842, the API on 4840, the app on 5273.
set -e

REPO="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO"

export DATABASE_URL="${FAKE_DATABASE_URL:-postgres://localhost:5432/email_triage_fake}"
export API_PORT="${FAKE_API_PORT:-4840}"
export FAKE_GMAIL_PORT="${FAKE_GMAIL_PORT:-4841}"
export FAKE_GMAIL_URL="http://127.0.0.1:$FAKE_GMAIL_PORT/"
export FAKE_OLLAMA_PORT="${FAKE_OLLAMA_PORT:-4842}"
export OLLAMA_URL="http://127.0.0.1:$FAKE_OLLAMA_PORT"
WEB_PORT="${FAKE_WEB_PORT:-5273}"

# Creates the database the first time, and keeps its tables up to date.
DB_NAME="${DATABASE_URL##*/}"
PG_BIN="${PG_BIN:-/opt/homebrew/opt/postgresql@17/bin}"
if ! "$PG_BIN/psql" -lqt postgres | cut -d'|' -f1 | grep -qw "$DB_NAME"; then
  "$PG_BIN/createdb" "$DB_NAME"
  echo "Created $DB_NAME. Set its password with:"
  echo "  DATABASE_URL=$DATABASE_URL npm run set-password"
fi
npm run db:migrate --silent

# The fake Gmail starts fresh each time, so the database starts fresh too.
"$PG_BIN/psql" -q "$DATABASE_URL" -c 'truncate messages, sync_state' >/dev/null

echo "Open http://localhost:$WEB_PORT"
echo "Deliver a new made-up email: curl -X POST http://127.0.0.1:$FAKE_GMAIL_PORT/control/deliver"
exec npx concurrently -k -n gmail,ollama,api,worker,web -c magenta,cyan,blue,yellow,green \
  "npm run fake-gmail -w server" \
  "npm run fake-ollama -w server" \
  "npm run dev -w server" \
  "npm run worker -w server" \
  "npm run dev -w client -- --port $WEB_PORT --strictPort"
