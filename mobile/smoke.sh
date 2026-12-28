#!/usr/bin/env bash
# Emulator check (CI): the APK installs, opens the first-run screen, saves an address, loads a
# page and survives a restart. Uses example.com, not the real site.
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

adb install -r StockDash.apk
adb shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 >/dev/null
wait_for "StockDash 앱 설정"
adb exec-out screencap -p > smoke/1-settings.png
tap "사이트 주소"
sleep 1
adb shell input text "example.com"
adb shell input keyevent 111 # close the keyboard
sleep 1
tap "저장"
wait_for "Example Domain"
adb exec-out screencap -p > smoke/2-site.png
adb shell am force-stop $PKG
adb shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 >/dev/null
wait_for "Example Domain"

# Automatic update: an old build replaces itself with the latest release once it leaves the screen.
LATEST=$(curl -fsSL https://github.com/youngseonglee-create/stockdash/releases/latest/download/version.json | jq -r .version || true)
if [ -z "$LATEST" ]; then
  echo "skipped: update test (nothing released yet)"
else
  adb uninstall $PKG
  adb install old.apk
  adb shell appops set $PKG REQUEST_INSTALL_PACKAGES allow
  adb shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 >/dev/null
  wait_for "켜짐 · 현재 0.0.1"
  adb exec-out screencap -p > smoke/3-old.png
  sleep 40 # quiet download; nothing is tapped or confirmed
  adb shell input keyevent KEYCODE_HOME
  for _ in $(seq 30); do
    adb shell dumpsys package $PKG | grep -q "versionName=$LATEST" && break
    sleep 2
  done
  adb shell dumpsys package $PKG | grep "versionName=$LATEST" || { adb logcat -d -t 400 | grep -iE "packageinstaller|updater|ReactNativeJS" | tail -40; adb exec-out screencap -p > smoke/failed.png; exit 1; }
  echo "ok: updated 0.0.1 → $LATEST"
fi
echo "smoke: all checks passed"
