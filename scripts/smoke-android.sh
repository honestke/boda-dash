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
adb logcat -c
adb shell am start -W -n com.honestke.bodadash/.MainActivity
start=$SECONDS
until [ "$(shot title)" -gt 300000 ]; do
  if [ $((SECONDS - start)) -gt 360 ]; then echo 'The game never finished loading'; exit 1; fi
  sleep 5
done
echo "Loaded in about $((SECONDS - start)) s"
adb shell input keyevent KEYCODE_ENTER
sleep 45
[ "$(shot play)" -gt 300000 ] || { echo 'No 3D picture after pressing Play'; exit 1; }
adb shell pidof com.honestke.bodadash
if adb logcat -d | grep -q 'FATAL EXCEPTION'; then echo 'The app crashed'; exit 1; fi
