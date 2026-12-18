#!/bin/bash
set -eu
cd "$(dirname "$0")/../../.."
name=com.lavika.editorial-carousel
plist="$HOME/Library/LaunchAgents/$name.plist"
base="$HOME/LAVIKA-SPORT"
mkdir -p "$HOME/Library/LaunchAgents" "$base/logs"
test -x "$(command -v codex)"
test -f "$base/repos/control/.env.local"
cat > "$plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>$name</string>
<key>WorkingDirectory</key><string>$PWD</string>
<key>ProgramArguments</key><array><string>$(command -v node)</string><string>--env-file=$base/repos/control/.env.local</string><string>scripts/daemons/editorial/worker.mjs</string><string>--watch</string></array>
<key>EnvironmentVariables</key><dict><key>PATH</key><string>/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin</string><key>CAROUSEL_CODEX</key><string>$(command -v codex)</string></dict>
<key>KeepAlive</key><true/><key>RunAtLoad</key><true/>
<key>StandardOutPath</key><string>$base/logs/$name.log</string>
<key>StandardErrorPath</key><string>$base/logs/$name.err</string>
</dict></plist>
PLIST
plutil -lint "$plist"
domain="gui/$(id -u)"
launchctl bootout "$domain/$name" 2>/dev/null || true
launchctl bootstrap "$domain" "$plist"
launchctl kickstart "$domain/$name"
