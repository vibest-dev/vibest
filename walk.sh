set -uo pipefail
export OUT=$PWD/walk-out REPO=$PWD
p=$HOME/pretend trial=$HOME/Vibest-trial files=$RUNNER_TEMP/files
mkdir -p "$OUT/pictures" "$p/phones" "$p/bin" "$files"
bad=0
is() { if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "WRONG $1: expected <$2>, got <$3>"; bad=$((bad + 1)); fi; }
says() { if grep -qF -- "$2" "$OUT/$1.txt"; then echo "ok    $1 says: $2"; else echo "WRONG $1 does not say: $2"; bad=$((bad + 1)); fi; }
silent() { if grep -qF -- "$2" "$OUT/$1.txt"; then echo "WRONG $1 says: $2"; bad=$((bad + 1)); else echo "ok    $1 does not say: $2"; fi; }
picture() { screencapture -x "$OUT/pictures/$1.png"; }

echo "== the folder, laid as on the M1"
find built -name '*.tar.gz' -o -name '*.zip' -o -name '*.ipa' | while read -r f; do cp "$f" "$files/"; done
cp -R kit/. "$files/"
bash kit/place.sh "$trial" "$files" > "$OUT/place.txt" 2>&1; is "the folder is laid" 0 $?
tail -40 "$OUT/place.txt"
[ -x "$trial/Put on my iPhone.command" ] && [ -x "$trial/Connect my phone.command" ] && [ -f "$trial/phone/vibest-unsigned.ipa" ]; is "both files and the app are there" 0 $?

echo "== what Apple gives: a certificate, in a keychain of this machine"
/usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=Apple Development: Walk (AAAAAAAAAA)/OU=AAAAAAAAAA" -keyout "$p/key.pem" -out "$p/cert.pem" \
  -config <(printf '[req]\ndistinguished_name=d\nx509_extensions=e\n[d]\n[e]\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=critical,codeSigning\nbasicConstraints=critical,CA:false\n') 2> /dev/null
/usr/bin/openssl pkcs12 -export -inkey "$p/key.pem" -in "$p/cert.pem" -out "$p/walk.p12" -passout pass:walk
security create-keychain -p walk "$p/walk.keychain-db"; security unlock-keychain -p walk "$p/walk.keychain-db"; security set-keychain-settings "$p/walk.keychain-db"
security list-keychains -d user -s "$p/walk.keychain-db" $(security list-keychains -d user | tr -d '"')
security import "$p/walk.p12" -k "$p/walk.keychain-db" -P walk -T /usr/bin/codesign > /dev/null
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k walk "$p/walk.keychain-db" > /dev/null
sudo security add-trusted-cert -d -r trustRoot -p codeSign -k /Library/Keychains/System.keychain "$p/cert.pem"
/usr/bin/openssl x509 -in "$p/cert.pem" -outform der | shasum | cut -d ' ' -f 1 > "$p/identity"
security find-identity -v -p codesigning

install -m 755 pretend/xcrun pretend/xcodebuild "$p/bin/"
phone_json() { # file, state, transport, developer mode, iOS, how many
  jq -n --arg pairing "$2" --arg transport "$3" --arg mode "$4" --arg ios "$5" --argjson n "$6" '{info: {jsonVersion: 3}, result: {devices: [range($n) | {
    identifier: "A1A1AAA1-0011-1AA1-11A1-10A1111AA11A", connectionProperties: {pairingState: $pairing, transportType: $transport, tunnelState: "disconnected"},
    deviceProperties: {name: "Walk\u2019s iPhone", osVersionNumber: $ios, developerModeStatus: $mode}, hardwareProperties: {deviceType: "iPhone", platform: "iOS", udid: "00008140-000000000000001E"}}]}}' > "$p/phones/$1.json"
}
phone_json none paired wired enabled 26.2 0; phone_json wifi paired localNetwork enabled 26.2 1; phone_json two paired wired enabled 26.2 2
phone_json unpaired unpaired wired enabled 26.2 1; phone_json nodev paired wired disabled 26.2 1; phone_json ready paired wired enabled 26.2 1
phone_json new unsupported wired enabled 27.1 1; phone_json old paired wired enabled 16.7 1
queue() { local f=$1; shift; printf '%s\n' "$@" > "$p/$f"; }
put() { # name of the case, what is typed
  printf "$2" | PATH="$p/bin:$PATH" perl -e 'alarm 420; exec @ARGV' /bin/sh "$trial/parts/iphone.sh" > "$OUT/$1.txt" 2>&1
}

echo "== Apple's own programs, with no iPhone, no account"
xcodebuild -version; /usr/bin/xcrun devicectl list devices --timeout 5 --json-output "$OUT/real-devicectl.json" > /dev/null 2>&1; jq -c '[.info.jsonVersion, .result]' "$OUT/real-devicectl.json"
perl -e 'alarm 15; exec @ARGV' /bin/sh "$trial/parts/iphone.sh" > "$OUT/real-none.txt" 2>&1; cat "$OUT/real-none.txt"
says real-none "No iPhone on the cable."

echo "== everything is missing, one after the other"
queue phone none wifi two unpaired nodev nodev ready; queue install ok; queue launch untrusted untrusted locked ok; : > "$p/xcode-says"
teams='{ "0A-1" = ( { teamID = AAAAAAAAAA; teamName = "Walk (Personal Team)"; isFreeProvisioningTeam = 1; }, { teamID = BBBBBBBBBB; teamName = "Big Company"; isFreeProvisioningTeam = 0; } ); }'
(sleep 75; picture xcode-asks; defaults write com.apple.dt.Xcode IDEProvisioningTeamByIdentifier "$teams") &
put first 'x\n9\n1\n'; is "it ends well" 0 $?
cat "$OUT/first.txt"
for text in "No iPhone on the cable" "More than one iPhone" "does not trust this Mac" "Developer Mode is off" "Found Walk" "Xcode has no Apple account yet" "2) Big Company (paid)" \
  "VPN & Device Management" "Unlock the iPhone and it opens" "tap Enable" "Done. Vibest runs on Walk"; do says first "$text"; done
plutil -extract CFBundleIdentifier raw "$p/installed/Info.plist"
is "the id is the team's own" dev.vibest.mobile.trial.aaaaaaaaaa "$(plutil -extract CFBundleIdentifier raw "$p/installed/Info.plist")"
codesign -dvv --entitlements - "$p/installed" 2>&1 | tee "$OUT/signature.txt" | head -30
codesign --verify --deep --strict --verbose=1 "$p/installed" 2>&1 | tail -2
is "every framework carries the signature" "$(ls "$p/installed/Frameworks" | wc -l)" "$(for f in "$p"/installed/Frameworks/*; do codesign -dvv "$f" 2>&1 | grep -c 'Authority=Apple Development: Walk'; done | paste -sd+ - | bc | awk '{printf "%8d", $1}')"
grep xcodebuild "$p/calls" | head -1

echo "== the second time renews it"
profiles="$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"; mkdir -p "$profiles"
profile() { # name, id
  printf '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>Entitlements</key><dict><key>application-identifier</key><string>AAAAAAAAAA.%s</string></dict></dict></plist>' "$2" > "$p/kept.plist"
  /usr/bin/openssl smime -sign -nodetach -binary -outform der -signer "$p/cert.pem" -inkey "$p/key.pem" -in "$p/kept.plist" -out "$profiles/$1.mobileprovision"
}
profile ours dev.vibest.mobile.trial.aaaaaaaaaa; profile theirs com.example.other
queue phone ready; queue launch ok
put second ''; is "it ends well" 0 $?; cat "$OUT/second.txt"; silent second "Which one"; is "only its own old profile is put aside" theirs.mobileprovision "$(ls "$profiles" | paste -sd, -)"

echo "== what goes wrong"
fails() { printf '%s\n' "$2" > "$p/xcode-says"; put "$1" '1\n'; is "$1 ends with 1" 1 $?; says "$1" "$3"; }
fails account 'error: No Account for Team "AAAAAAAAAA". Add a new account in Accounts settings.' "not signed in to this Apple account"; queue phone ready
fails agreement 'error: Unable to process request - PLA Update available' "accept its agreement"
fails ids 'error: Your maximum App ID limit has been reached. You may create up to 10 App IDs every 7 days.' "10 apps in the last 7 days"
fails key 'Vibest-Trial.app: errSecInternalComponent' "choose Always Allow"
fails platform 'xcodebuild: error: Unable to find a destination matching the provided destination specifier: iOS 26.5 is not installed. Please download and install the platform from Xcode > Settings > Components.' "Settings > Components"
fails devices 'error: Your team has no devices from which to generate a provisioning profile.' "needs Xcode 27"
fails other 'error: Communication with Apple failed' "Communication with Apple failed"
: > "$p/xcode-says"
echo "== an iPhone with an iOS newer than Xcode"
echo registered > "$p/newer-ios"; queue install locked ok; queue launch ok; put newer '1\n'; is "newer ends well" 0 $?; says newer "Done. Vibest runs"; cat "$OUT/newer.txt"
echo not > "$p/newer-ios"; put unregistered '1\n'; is "unregistered ends with 1" 1 $?; says unregistered "needs Xcode 27"; mv "$p/newer-ios" "$p/was-newer"
queue install three; put three '1\n'; is "three ends with 1" 1 $?; says three "may have 3 apps"
queue install other; put lost '1\n'; is "lost ends with 1" 1 $?; says lost "disconnected"
queue install ok; queue launch other; put tap '1\n'; is "tap ends well" 0 $?; says tap "Tap it there to open it"
queue phone new; put new '1\n'; is "new ends with 1" 1 $?; says new "needs Xcode 27"
queue phone old; put old '1\n'; is "old ends with 1" 1 $?; says old "Update it first"
for f in account agreement ids key platform devices other unregistered three lost tap new old; do echo "-- $f"; cat "$OUT/$f.txt"; done

echo "== the words of the real xcodebuild, without an account"
queue phone ready
project="$trial/data/iphone/Vibest-Trial.xcodeproj"
/usr/bin/xcodebuild -showdestinations -project "$project" -scheme Vibest-Trial 2>&1 | tail -12
for destination in "generic/platform=iOS" "id=00008140-000000000000001E"; do
  echo "-- $destination"
  /usr/bin/xcodebuild build -project "$project" -scheme Vibest-Trial -configuration Release -destination "$destination" -destination-timeout 10 -derivedDataPath "$RUNNER_TEMP/real" \
    -allowProvisioningUpdates -allowProvisioningDeviceRegistration DEVELOPMENT_TEAM=AAAAAAAAAA PRODUCT_BUNDLE_IDENTIFIER=dev.vibest.mobile.trial.aaaaaaaaaa 2>&1 | grep -iE 'error|destination' | head -12
done
mv "$p/bin/xcodebuild" "$p/xcodebuild"; put real '1\n'; is "the real xcodebuild refuses" 1 $?; cat "$OUT/real.txt"; mv "$p/xcodebuild" "$p/bin/xcodebuild"

echo "== the same signature by hand on the simulator's app: it starts under the other id"
app=$RUNNER_TEMP/sim/Vibest.app work=$RUNNER_TEMP/sim; mkdir -p "$work"; cp -R "$trial/phone/Vibest.app" "$app"
plutil -replace CFBundleIdentifier -string dev.vibest.mobile.trial.aaaaaaaaaa "$app/Info.plist"
echo '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict/></plist>' > "$work/none.plist"
eval "$(sed -n '/^sign() {/,/^}/p' "$trial/parts/iphone.sh")"
sign - "$work/none.plist"; is "it signs" 0 $?; cat "$work/log.txt" | tail -3
sim=$(xcrun simctl create Walk "iPhone 17"); xcrun simctl boot "$sim"; xcrun simctl bootstatus "$sim" -b > /dev/null
xcrun simctl install "$sim" "$app"; is "it installs" 0 $?
xcrun simctl launch "$sim" dev.vibest.mobile.trial.aaaaaaaaaa; is "it starts" 0 $?
sleep 25; xcrun simctl io "$sim" screenshot "$OUT/pictures/simulator.png" > /dev/null 2>&1
xcrun simctl spawn "$sim" launchctl list | grep dev.vibest.mobile.trial; is "it still runs" 0 $?
xcrun simctl shutdown "$sim"

echo "== the code for the phone, by a double-click, with Tailscale only as its app"
osascript -e 'quit app "Xcode"' > /dev/null 2>&1; sleep 3
sudo mkdir -p /Applications/Tailscale.app/Contents/MacOS; sudo install -m 755 pretend/Tailscale /Applications/Tailscale.app/Contents/MacOS/Tailscale
command -v tailscale; : > "$p/calls"
say_connect() { script -q "$OUT/$1.txt" /bin/sh "$trial/parts/connect.sh" > /dev/null 2>&1 < /dev/null; }
echo '{"state":"Stopped","serve":{}}' > "$p/tailscale.json"; say_connect stopped; is "stopped ends with 1" 1 $?; says stopped "Tailscale is not connected"
echo '{"state":"Running","https":false,"serve":{}}' > "$p/tailscale.json"; say_connect nohttps; is "nohttps ends with 1" 1 $?; says nohttps "HTTPS certificates are off"
cat "$OUT/stopped.txt" "$OUT/nohttps.txt"
echo '{"state":"Running","serve":{}}' > "$p/tailscale.json"
open "$trial/Connect my phone.command"; sleep 20; picture terminal
swift decode.swift "$OUT/pictures/terminal.png" > "$OUT/scanned.txt"; sed 's/code=.*/code=…/' "$OUT/scanned.txt"
grep -qE '^https://mini\.tail1\.ts\.net/auth/enter\?code=' "$OUT/scanned.txt"; is "the code on the screen can be scanned" 0 $?
target=$(jq -r '.serve["443"]' "$p/tailscale.json")
is "Tailscale leads to the trial's Vibest" 200 "$(curl -s -o /dev/null -w '%{http_code}' -H 'Host: mini.tail1.ts.net' -H 'x-forwarded-proto: https' -H 'x-forwarded-host: mini.tail1.ts.net' -H 'x-forwarded-for: 100.64.0.7' "$target$(sed 's#https://[^/]*##' "$OUT/scanned.txt")")"
is "its own vibest serves" "$trial/app/bin/vibest" "$(plutil -extract command.0 raw "$trial/data/vibest/vibestd.json")"
grep -c WINDOW "$p/calls"; is "Tailscale was never asked in a way that opens its window" 0 "$(grep -c WINDOW "$p/calls")"
(. "$trial/parts/env.sh" 2> /dev/null; true)

echo "== something else is at the first port"
VIBEST_HOME="$trial/data/vibest" "$trial/app/bin/vibest" server stop; sleep 1
rm -rf "$trial/data/vibest"
echo '{"state":"Running","serve":{"443":"http://127.0.0.1:3000"}}' > "$p/tailscale.json"
say_connect taken; is "taken ends well" 0 $?; says taken ":8443/auth/enter"; is "the other address is left alone" http://127.0.0.1:3000 "$(jq -r '.serve["443"]' "$p/tailscale.json")"
silent taken "already serves something else"
echo "== Tailscale is not there"
VIBEST_HOME="$trial/data/vibest" "$trial/app/bin/vibest" server stop; sleep 1
sudo mv /Applications/Tailscale.app /Applications/None.app; say_connect missing; is "missing ends with 1" 1 $?; says missing "not installed"; cat "$OUT/missing.txt"
/bin/sh "$trial/parts/stop.sh"
sed -i '' 's/code=[^[:space:]]*/code=…/' "$OUT"/*.txt
echo "$bad wrong"
[ $bad = 0 ]
