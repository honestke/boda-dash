#!/usr/bin/env bash
# Install the APK on a running emulator, open it, press Play and take pictures.
# The plain loading screen makes a small picture; the 3D city makes a big one.
set -e
mkdir -p smoke
trap 'adb logcat -d > smoke/log.txt' EXIT
shot() { adb exec-out screencap -p > "smoke/$1.png"; stat -c %s "smoke/$1.png"; }

adb install boda-dash.apk
# Skip Android's one-time full screen tip, which would take the key press meant for Play.
adb shell settings put secure immersive_mode_confirmations confirmed
# The slow emulator's own home screen may stop responding; keep its message off the game.
adb shell settings put global hide_error_dialogs 1
adb shell am force-stop com.google.android.apps.nexuslauncher || true
adb logcat -c
adb shell am start -W -n com.honestke.bodadash/.MainActivity
start=$SECONDS
until [ "$(shot title)" -gt 300000 ]; do
  if [ $((SECONDS - start)) -gt 360 ]; then echo 'The game never finished loading'; exit 1; fi
  sleep 5
done
echo "Loaded in about $((SECONDS - start)) s"
# Tap Play like a finger, until its yellow button is gone. Positions are for the 2400x1080 Pixel 6 profile.
play_button() { # colour just above the word Play, as "r g b"
  adb exec-out screencap | tail -c +$((16 + (780 * 2400 + 389) * 4 + 1)) | head -c 3 | od -An -tu1 | xargs
}
set +o pipefail
for try in 1 2 3; do
  echo "Play button colour: $(play_button)"
  adb shell input swipe 389 824 389 824 150
  sleep 30
  read -r r g b <<< "$(play_button)"
  echo "After the tap: $r $g $b"
  # Still yellow, even if dimmed by something on top.
  if [ "$r" -gt 80 ] && [ $((g * 10)) -gt $((r * 7)) ] && [ $((b * 2)) -lt "$r" ]; then continue; fi
  started=yes
  break
done
[ "$(shot play)" -gt 300000 ] || { echo 'No 3D picture after pressing Play'; exit 1; }
[ "$started" = yes ] || { echo 'Still on the title screen after tapping Play'; exit 1; }
adb shell pidof com.honestke.bodadash
if adb logcat -d | grep -q 'FATAL EXCEPTION'; then echo 'The app crashed'; exit 1; fi
