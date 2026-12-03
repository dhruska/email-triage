#!/bin/zsh
# Stops Email Triage's background services and removes them. Your data stays in Postgres, and the
# Gmail sign-in stays in your Keychain (npm run gmail:sign-out removes it).
set -eo pipefail

LABELS="${LABEL_PREFIX:-com.emailtriage}"
for label in "$LABELS.server" "$LABELS.worker" "$LABELS.updater"; do
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  rm -f "$HOME/Library/LaunchAgents/$label.plist"
done
# Stopping finishes after bootout returns; wait until they're all gone.
for label in "$LABELS.server" "$LABELS.worker" "$LABELS.updater"; do
  for _ in {1..50}; do
    launchctl print "gui/$(id -u)/$label" >/dev/null 2>&1 || break
    sleep 0.2
  done
done
echo "Email Triage's services are stopped and removed."
