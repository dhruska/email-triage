#!/bin/zsh
# Installs Email Triage as two macOS background services (launchd agents) that start when you log
# in and restart if they stop: the web app, and the worker that syncs Gmail. Run it again any
# time; it replaces and restarts both.
#
# It also installs the updater, a job that runs only when Settings' Update button starts it: it
# runs deploy/update.sh, which restarts the web app, so the web app can't run it itself.
#
# They run as you, in your login session, so the worker can read the Gmail sign-in from your
# login Keychain. For testing, LABEL_PREFIX, DATABASE_URL, API_PORT and UPDATE_STATE_DIR set when
# running this go into the services too.
set -eo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
LABELS="${LABEL_PREFIX:-com.emailtriage}"
LOGS="$HOME/Library/Logs/EmailTriage"
DOMAIN="gui/$(id -u)"

if [[ ! -f "$REPO/server/dist/index.js" || ! -f "$REPO/server/dist/worker.js" || ! -f "$REPO/client/dist/index.html" ]]; then
  echo "Build the app first: npm run build" >&2
  exit 1
fi

# The services run the project's Node version, found through nvm.
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
source "$NVM_DIR/nvm.sh"
cd "$REPO"
nvm use >/dev/null
NODE="$(command -v node)"

extra_env=""
for name in DATABASE_URL API_PORT UPDATE_STATE_DIR; do
  if [[ -n "${(P)name}" ]]; then
    extra_env+="    <key>$name</key><string>${(P)name}</string>"$'\n'
  fi
done

mkdir -p "$LOGS" "$HOME/Library/LaunchAgents"

install_agent() {
  local label="$1" script="$2"
  local plist="$HOME/Library/LaunchAgents/$label.plist"
  cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array>
    <string>$NODE</string>
    <string>$REPO/$script</string>
  </array>
  <key>WorkingDirectory</key><string>$REPO</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>NODE_ENV</key><string>production</string>
    <key>UPDATER_LABEL</key><string>$LABELS.updater</string>
$extra_env  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$LOGS/$label.log</string>
  <key>StandardErrorPath</key><string>$LOGS/$label.log</string>
</dict>
</plist>
PLIST

  reload "$label" "$plist"
}

# Replaces any running copy, then loads the new one. Stopping finishes after bootout returns, so
# it waits for the old copy to be gone, or loading the new one fails.
reload() {
  launchctl bootout "$DOMAIN/$1" 2>/dev/null || true
  for _ in {1..50}; do
    launchctl print "$DOMAIN/$1" >/dev/null 2>&1 || break
    sleep 0.2
  done
  launchctl bootstrap "$DOMAIN" "$2"
}

# The updater: loaded, but it runs only when the web app starts it (launchctl kickstart).
install_updater() {
  local label="$LABELS.updater"
  local plist="$HOME/Library/LaunchAgents/$label.plist"
  local env="$extra_env"
  [[ -n "$LABEL_PREFIX" ]] && env+="    <key>LABEL_PREFIX</key><string>$LABEL_PREFIX</string>"$'\n'
  cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>ProgramArguments</key>
  <array>
    <string>/bin/zsh</string>
    <string>$REPO/deploy/update.sh</string>
  </array>
  <key>WorkingDirectory</key><string>$REPO</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>EMAIL_TRIAGE_UPDATER</key><string>1</string>
$env  </dict>
  <key>StandardOutPath</key><string>$LOGS/$label.log</string>
  <key>StandardErrorPath</key><string>$LOGS/$label.log</string>
</dict>
</plist>
PLIST
  # When the updater itself is running this, reloading it would stop the update partway. The new
  # file takes effect the next time this runs any other way.
  [[ -n "$EMAIL_TRIAGE_UPDATER" ]] || reload "$label" "$plist"
}

install_agent "$LABELS.server" server/dist/index.js
install_agent "$LABELS.worker" server/dist/worker.js
install_updater
echo "Email Triage's services ($LABELS.server and $LABELS.worker) are installed and starting."
echo "Settings' Update button runs $LABELS.updater."
echo "They start whenever you log in. Logs: $LOGS"
