#!/bin/bash
set -euo pipefail
# Match the simulator runtime to the Xcode SDK selected on this runner.
sdk=$(xcrun --sdk iphonesimulator --show-sdk-version)
udid=$(xcrun simctl list devices available -j | python3 -c '
import json,sys
devices=json.load(sys.stdin)["devices"]
for runtime in sorted(devices,reverse=True):
    choices=[d for d in devices[runtime] if d["name"].startswith("iPhone")]
    if choices and runtime.split(".iOS-")[-1].split("-")[0]==sys.argv[1].split(".")[0]:
        print(choices[0]["udid"])
        break
' "$sdk")
test -n "$udid"
xcrun simctl boot "$udid"
open -a Simulator --args -CurrentDeviceUDID "$udid"
xcrun simctl bootstatus "$udid" -b
xcrun simctl list devices booted
xcrun simctl launch "$udid" com.apple.mobilesafari
sudo safaridriver --enable
safaridriver -p 4444 >/tmp/mobile-audio-webdriver.log 2>&1 &
for i in {1..30}; do curl -fsS http://127.0.0.1:4444/status >/dev/null && break; sleep 1; done
curl -fsS http://127.0.0.1:4444/status
echo "IOS_SIMULATOR_UDID=$udid" >> "$GITHUB_ENV"
