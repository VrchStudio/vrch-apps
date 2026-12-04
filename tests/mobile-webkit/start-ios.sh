#!/bin/bash
set -euo pipefail
udid=$(xcrun simctl list devices available -j | python3 -c '
import json,sys
devices=json.load(sys.stdin)["devices"]
for runtime in sorted(devices,reverse=True):
    choices=[d for d in devices[runtime] if d["name"].startswith("iPhone")]
    if choices and ".iOS-" in runtime:
        print(choices[0]["udid"])
        break
')
test -n "$udid"
xcrun simctl boot "$udid"
xcrun simctl bootstatus "$udid" -b
sudo safaridriver --enable
safaridriver -p 4444 >/tmp/mobile-audio-webdriver.log 2>&1 &
for i in {1..30}; do curl -fsS http://127.0.0.1:4444/status >/dev/null && break; sleep 1; done
echo "IOS_SIMULATOR_UDID=$udid" >> "$GITHUB_ENV"
node - "$udid" <<'JS'
(async()=>{
  const endpoint='http://127.0.0.1:4444/session';
  const capabilities={alwaysMatch:{platformName:'iOS',browserName:'Safari','safari:useSimulator':true,'safari:deviceUDID':process.argv[2]}};
  const result=await (await fetch(endpoint,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({capabilities})})).json();
  if(!result.value.sessionId)throw Error(JSON.stringify(result));
  console.log(result.value.capabilities);
  await fetch(endpoint+'/'+result.value.sessionId,{method:'DELETE'});
})().catch(e=>{console.error(e);process.exitCode=1;});
JS
