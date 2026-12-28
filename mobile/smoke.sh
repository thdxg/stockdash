#!/usr/bin/env bash
# Emulator check (CI): the APK installs, asks its first-run question, opens the site's login
# page (reads it only, never logs in), and an older build updates itself.
set -euo pipefail
PKG=app.stockdash.mobile
mkdir -p smoke

dump() { adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1 && adb shell cat /sdcard/ui.xml || true; }
wait_for() { # text
  for _ in $(seq 30); do
    if dump | grep -qF "$1"; then echo "ok: $1"; return; fi
    sleep 2
  done
  echo "not found: $1"; dump | head -c 4000; adb logcat -d -t 200 '*:E'; adb exec-out screencap -p > smoke/failed.png; exit 1
}
tap() { # text or description
  local b
  b=$(dump | grep -oE "<node[^>]*(text|content-desc)=\"$1\"[^>]*>" | tail -1 | grep -oE 'bounds="[^"]*"' | grep -oE '[0-9]+' | tr '\n' ' ')
  read -r x1 y1 x2 y2 <<<"$b"
  adb shell input tap $(((x1 + x2) / 2)) $(((y1 + y2) / 2))
}

start() { adb shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 >/dev/null; }
LOGIN="비밀번호를 입력하세요" # the site's login page

adb install -r StockDash.apk
adb shell pm grant $PKG android.permission.POST_NOTIFICATIONS
adb shell dumpsys deviceidle whitelist +$PKG
start
wait_for "자동 업데이트를 켤까요?"
adb exec-out screencap -p > smoke/1-first-run.png
tap "나중에"
wait_for "$LOGIN"
adb exec-out screencap -p > smoke/2-site.png
adb shell am force-stop $PKG
start
wait_for "$LOGIN" # and no second question over it

# Automatic update: an old build replaces itself with the latest release once it leaves the screen.
LATEST=$(curl -fsSL https://github.com/youngseonglee-create/stockdash/releases/latest/download/version.json | jq -r .version || true)
if [ -z "$LATEST" ]; then
  echo "skipped: update test (nothing released yet)"
else
  adb uninstall $PKG
  adb install old.apk
  adb shell dumpsys package $PKG | grep "versionName=0.0.1"
  adb shell appops set $PKG REQUEST_INSTALL_PACKAGES allow
  adb shell pm grant $PKG android.permission.POST_NOTIFICATIONS
  adb shell dumpsys deviceidle whitelist +$PKG
  start
  wait_for "$LOGIN"
  adb exec-out screencap -p > smoke/3-old.png
  sleep 15 # quiet download, finished off screen if slower; nothing is tapped or confirmed
  adb shell input keyevent KEYCODE_HOME
  for _ in $(seq 30); do
    adb shell dumpsys package $PKG | grep -q "versionName=$LATEST" && break
    sleep 2
  done
  adb shell dumpsys package $PKG | grep "versionName=$LATEST" || { adb logcat -d -t 400 | grep -iE "packageinstaller|updater|ReactNativeJS" | tail -40; adb exec-out screencap -p > smoke/failed.png; exit 1; }
  echo "ok: updated 0.0.1 → $LATEST"
fi
echo "smoke: all checks passed"
