#!/bin/zsh
# Updates Email Triage to the latest version: backs up the database, pulls the code, installs,
# builds, migrates the database, restarts the services and checks the app answers.
#
# If any step fails, it goes back to the version it started from and restarts that, so the app
# stays up. Database changes run all or nothing, and the backup is there if one ever needs undoing.
#
# Run it over SSH, or press Update in the app's Settings, which runs it in the background through
# the updater service that deploy/install-service.sh installs. Its progress goes to a status file
# the app reads.
set -o pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO"
STATE_DIR="${UPDATE_STATE_DIR:-$HOME/Library/Application Support/Email Triage}"
STATUS="$STATE_DIR/update-status.json"
LOCK="$STATE_DIR/update.lock"
mkdir -p "$STATE_DIR"

setting() { grep -E "^$1=" "$REPO/.env" 2>/dev/null | cut -d= -f2-; }
PORT="${API_PORT:-$(setting API_PORT)}"
PORT="${PORT:-4740}"  # The app's own default when .env sets none.
BACKUPS="${BACKUP_DIRS:-$(setting BACKUP_DIRS)}"

# One update at a time. A lock left by an update that was stopped partway is taken over.
if ! (set -o noclobber; echo $$ > "$LOCK") 2>/dev/null; then
  other="$(cat "$LOCK" 2>/dev/null)"
  if [[ -n "$other" ]] && kill -0 "$other" 2>/dev/null; then
    echo "An update is already running (process $other)." >&2
    exit 1
  fi
  echo $$ > "$LOCK"
fi
trap 'rm -f "$LOCK"' EXIT

export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
source "$NVM_DIR/nvm.sh"

FROM="$(git rev-parse HEAD)"
TO=""
STARTED="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "$STARTED Updating Email Triage from ${FROM:0:7}…"

# Records progress for the app: state (running, succeeded or failed), step, and after a failure
# whether the version it started from is running again.
write_status() {
  local finished=null to=null
  [[ "$1" != running ]] && finished="\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\""
  [[ -n "$TO" ]] && to="\"$TO\""
  printf '{"state":"%s","step":"%s","from":"%s","to":%s,"startedAt":"%s","finishedAt":%s,"onPreviousVersion":%s}\n' \
    "$1" "$2" "$FROM" "$to" "$STARTED" "$finished" "${3:-false}" > "$STATUS.tmp" &&
    mv "$STATUS.tmp" "$STATUS"
}

# Waits for the restarted app to answer, and to keep answering, so one that starts and then
# crashes counts as a failure.
app_answers() {
  for _ in {1..60}; do
    if curl -fsS "http://127.0.0.1:$PORT/api/hello" >/dev/null 2>&1; then
      sleep 5
      curl -fsS "http://127.0.0.1:$PORT/api/hello" >/dev/null 2>&1
      return
    fi
    sleep 1
  done
  return 1
}

restart() {
  "$REPO/deploy/install-service.sh" || return
  # The backup job runs the project's Node version too, which may have changed. A test copy
  # (LABEL_PREFIX) leaves the real backup job alone.
  if [[ -z "$LABEL_PREFIX" && -f "$HOME/Library/LaunchAgents/com.emailtriage.backup.plist" ]]; then
    "$REPO/deploy/install-backups.sh" >/dev/null || return
  fi
}

# Stops at a failed step. Before the code changed, nothing needs undoing; after, it goes back to
# the version it started from, rebuilds it and restarts it.
fail() {
  local step="$1"
  echo "The update stopped at: $step."
  if [[ "$step" == backup || "$step" == pull ]]; then
    write_status failed "$step" true
    echo "Nothing was changed. Email Triage is still on ${FROM:0:7}."
    exit 1
  fi
  echo "Going back to ${FROM:0:7}…"
  write_status running rollback
  if git reset --keep "$FROM" &&
    nvm install >/dev/null && nvm use >/dev/null &&
    npm ci --no-audit --no-fund && npm run build && restart && app_answers; then
    write_status failed "$step" true
    echo "Email Triage is back on ${FROM:0:7}."
  else
    write_status failed "$step" false
    echo "Going back didn't work either. See docs/self-hosting.md, Troubleshooting."
  fi
  exit 1
}

if [[ -n "$BACKUPS" && -f "$REPO/server/dist/backup-cli.js" ]]; then
  echo "Backing up the database…"
  write_status running backup
  nvm use >/dev/null && node server/dist/backup-cli.js backup || fail backup
fi

echo "Getting the latest code…"
write_status running pull
git pull --ff-only || fail pull
TO="$(git rev-parse HEAD)"

echo "Installing…"
write_status running install
{ nvm install >/dev/null && nvm use >/dev/null && npm ci --no-audit --no-fund; } || fail install

echo "Building…"
write_status running build
npm run build || fail build

echo "Updating the database…"
write_status running migrate
npm run db:migrate || fail migrate

echo "Restarting…"
write_status running restart
restart || fail restart

echo "Checking the new version started…"
write_status running start
app_answers || fail start

write_status succeeded start
echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) Email Triage is on ${TO:0:7}."
"$REPO/deploy/status.sh"
