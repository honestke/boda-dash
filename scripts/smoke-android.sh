#!/usr/bin/env bash
# Install the APK on a running emulator, open it, press Play and take pictures.
set -e
mkdir -p smoke
adb install boda-dash.apk
adb logcat -c
adb shell am start -W -n com.honestke.bodadash/.MainActivity
sleep 60
adb exec-out screencap -p > smoke/title.png
# Enter starts the game from the title screen button that Tab reaches first.
adb shell input keyevent KEYCODE_TAB
adb shell input keyevent KEYCODE_ENTER
sleep 40
adb exec-out screencap -p > smoke/play.png
adb logcat -d > smoke/log.txt
adb shell pidof com.honestke.bodadash
if grep -q 'FATAL EXCEPTION' smoke/log.txt; then echo 'The app crashed'; exit 1; fi
