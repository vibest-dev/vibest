#!/bin/sh
# Puts the phone app of the set on the iPhone on the cable, signed with the Apple account that is in Xcode, and opens it.
# Nothing is compiled but an empty app: building it is what makes Xcode get a certificate, register the iPhone and fetch
# the profile. The app of the set takes these over. It waits for what is missing and goes on by itself.
set -eu
trial=$(cd "$(dirname "$0")/.." && pwd -P)
work=$trial/data/iphone
empty=$work/Vibest-Trial.xcodeproj
umask 077
mkdir -p "$work"
export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"

say() { printf '\n%s\n' "$*"; }
stop() { say "$*"; exit 1; }
log_has() { grep -qiE "$1" "$work/log.txt"; }
xcode() { xcodebuild -version | sed -n 's/^Xcode //p'; }
too_old="It needs Xcode 27:
  1. System Settings > General > Software Update: macOS 26.6 or later. The Mac restarts once.
  2. App Store > Xcode > Update (3 GB).
  3. Open Xcode once, let it finish, then Settings > Components > iOS > Get (several GB).
  4. Double-click this again."

[ -x "$DEVELOPER_DIR/usr/bin/xcodebuild" ] || stop "Xcode is missing. Install it from the App Store, open it once, then double-click this again."
xcodebuild -checkFirstLaunchStatus > /dev/null 2>&1 || stop "Xcode was never opened on this Mac. Open it once, let it finish, then double-click this again."

# One line: what is missing (or "ready"), id, iOS, name.
phone() {
  xcrun devicectl list devices --timeout 5 --json-output "$work/devices.json" > /dev/null 2>&1 || true
  osascript -l JavaScript - "$work/devices.json" << 'EOF'
function run([file]) {
  const text = ObjC.unwrap($.NSString.stringWithContentsOfFileEncodingError(file, $.NSUTF8StringEncoding, null))
  const all = text ? JSON.parse(text).result?.devices ?? [] : []
  const wired = all.filter((d) => d.hardwareProperties?.deviceType === "iPhone" && d.connectionProperties?.transportType === "wired")
  if (wired.length !== 1) return wired.length ? "several" : "none"
  const { identifier, hardwareProperties: h, deviceProperties: p = {}, connectionProperties: c } = wired[0]
  const old = parseFloat(p.osVersionNumber) < 17
  const state = c.pairingState === "unsupported" ? "unsupported" : old ? "old" : c.pairingState !== "paired" ? "unpaired" : p.developerModeStatus === "disabled" ? "developer" : "ready"
  return [state, h.udid ?? identifier, p.osVersionNumber ?? "0", p.name ?? "iPhone"].join("\t")
}
EOF
}

# One line a team: id, "free" or "paid", name.
teams() {
  osascript -l JavaScript - << 'EOF'
function run() {
  const lines = {}
  for (const domain of ["com.apple.dt.Xcode", "com.apple.dt.xcodebuild"])
    for (const key of ["IDEProvisioningTeamByIdentifier", "IDEProvisioningTeams"]) {
      const accounts = ObjC.deepUnwrap($.NSUserDefaults.alloc.initWithSuiteName(domain).objectForKey(key)) ?? {}
      for (const team of Object.values(accounts).flat())
        if (team.teamID) lines[team.teamID] = [team.teamID, Number(team.isFreeProvisioningTeam) ? "free" : "paid", team.teamName ?? ""].join("\t")
    }
  return Object.values(lines).join("\n")
}
EOF
}

make_empty() {
  mkdir -p "$empty"
  echo 'int main(void) { return 0; }' > "$work/main.c"
  cat > "$empty/project.pbxproj" << 'EOF'
// !$*UTF8*$!
{
  archiveVersion = 1; classes = {}; objectVersion = 56;
  objects = {
    A00000000000000000000001 = { isa = PBXProject; attributes = { LastUpgradeCheck = 2600; }; buildConfigurationList = A00000000000000000000008; compatibilityVersion = "Xcode 14.0"; developmentRegion = en; hasScannedForEncodings = 0; knownRegions = (en); mainGroup = A00000000000000000000002; projectDirPath = ""; projectRoot = ""; targets = (A00000000000000000000003); };
    A00000000000000000000002 = { isa = PBXGroup; children = (A00000000000000000000004); sourceTree = "<group>"; };
    A00000000000000000000003 = { isa = PBXNativeTarget; buildConfigurationList = A00000000000000000000009; buildPhases = (A00000000000000000000006); buildRules = (); dependencies = (); name = "Vibest-Trial"; productName = "Vibest-Trial"; productReference = A00000000000000000000007; productType = "com.apple.product-type.application"; };
    A00000000000000000000004 = { isa = PBXFileReference; lastKnownFileType = sourcecode.c.c; path = main.c; sourceTree = "<group>"; };
    A00000000000000000000005 = { isa = PBXBuildFile; fileRef = A00000000000000000000004; };
    A00000000000000000000006 = { isa = PBXSourcesBuildPhase; buildActionMask = 2147483647; files = (A00000000000000000000005); runOnlyForDeploymentPostprocessing = 0; };
    A00000000000000000000007 = { isa = PBXFileReference; explicitFileType = wrapper.application; includeInIndex = 0; path = "Vibest-Trial.app"; sourceTree = BUILT_PRODUCTS_DIR; };
    A00000000000000000000008 = { isa = XCConfigurationList; buildConfigurations = (A0000000000000000000000A); defaultConfigurationIsVisible = 0; defaultConfigurationName = Release; };
    A00000000000000000000009 = { isa = XCConfigurationList; buildConfigurations = (A0000000000000000000000B); defaultConfigurationIsVisible = 0; defaultConfigurationName = Release; };
    A0000000000000000000000A = { isa = XCBuildConfiguration; name = Release; buildSettings = { SDKROOT = iphoneos; IPHONEOS_DEPLOYMENT_TARGET = 16.4; }; };
    A0000000000000000000000B = { isa = XCBuildConfiguration; name = Release; buildSettings = { CODE_SIGN_STYLE = Automatic; GENERATE_INFOPLIST_FILE = YES; PRODUCT_BUNDLE_IDENTIFIER = "dev.vibest.mobile.trial"; PRODUCT_NAME = "Vibest-Trial"; TARGETED_DEVICE_FAMILY = 1; }; };
  };
  rootObject = A00000000000000000000001;
}
EOF
}
# The team that a person chose for the empty app in Xcode itself.
chosen_in_xcode() { sed -nE 's/.*DEVELOPMENT_TEAM = "?([A-Z0-9]{10})"?;.*/\1/p' "$empty/project.pbxproj" | head -1; }

# sign <identity> <entitlements>: what is inside first, then the app.
sign() {
  for inner in "$app"/Frameworks/*; do
    [ ! -e "$inner" ] || codesign --force --timestamp=none --sign "$1" "$inner" >> "$work/log.txt" 2>&1 || return 1
  done
  codesign --force --timestamp=none --sign "$1" --entitlements "$2" "$app" >> "$work/log.txt" 2>&1 &&
    codesign --verify --deep --strict "$app" >> "$work/log.txt" 2>&1
}

# 1. The iPhone.
told=
while :; do
  line=$(phone)
  state=$(printf '%s' "$line" | cut -f1) udid=$(printf '%s' "$line" | cut -f2)
  ios=$(printf '%s' "$line" | cut -f3) name=$(printf '%s' "$line" | cut -f4)
  [ "$state" != ready ] || break
  if [ "$state" != "$told" ]; then
    told=$state
    case $state in
      none) say "No iPhone on the cable. Connect it with a cable, unlock it, and tap Trust when it asks. This goes on by itself." ;;
      several) say "More than one iPhone is on a cable. Leave only the one that should get Vibest." ;;
      unpaired) say "This iPhone does not trust this Mac yet. Unlock it, tap Trust and type its code." ;;
      old) stop "$name has iOS $ios. Update it first: Settings > General > Software Update." ;;
      unsupported) stop "Xcode $(xcode) cannot work with this iPhone (iOS $ios). $too_old" ;;
      developer)
        say "Developer Mode is off on $name. On the iPhone: Settings > Privacy & Security > Developer Mode (at the very bottom) > on > Restart. After the restart unlock it, tap Enable and type its code. This goes on by itself." ;;
    esac
  fi
  [ "$state" != unpaired ] || xcrun devicectl manage pair --device "$udid" > /dev/null 2>&1 || true
  sleep 3
done
say "Found $name, iOS $ios."

# 2. The Apple account.
[ -f "$empty/project.pbxproj" ] || make_empty
told=
while :; do
  list=$(teams)
  [ -z "$list" ] || break
  team=$(chosen_in_xcode)
  if [ -n "$team" ]; then list=$(printf '%s\tunknown\t%s' "$team" "$team"); break; fi
  if [ -z "$told" ]; then
    told=yes
    open -a "${DEVELOPER_DIR%/Contents/Developer}" "$empty"
    say "Xcode has no Apple account yet. In Xcode, which opens now: menu Xcode > Settings > Accounts > + > Apple Account, and sign in. A free account is enough."
    echo "If Xcode first asks which components it should download, leave only iOS ticked."
    echo "Is your account there already? Then click Vibest-Trial at the top left, Signing & Capabilities, and choose your name as Team."
    echo "This goes on by itself."
  fi
  sleep 3
done
team=$(cat "$work/team" 2> /dev/null || true)
if ! printf '%s\n' "$list" | cut -f1 | grep -qx "${team:-none}"; then
  if [ "$(printf '%s\n' "$list" | wc -l)" -gt 1 ]; then
    say "Xcode knows more than one Apple team. Which one signs Vibest? Leave one of an employer alone."
    printf '%s\n' "$list" | awk -F '\t' '{ print "  " NR ") " $3 " (" $2 ")" }'
    team=
    while [ -z "$team" ]; do
      printf 'Number: '
      read -r number || exit 1
      case $number in '' | *[!0-9]*) continue ;; esac
      team=$(printf '%s\n' "$list" | sed -n "${number}p" | cut -f1)
    done
  else
    team=$(printf '%s' "$list" | cut -f1)
  fi
  echo "$team" > "$work/team"
fi

# 3. The signature. The id is one of this team alone: an id that one team has is lost to every other team.
id=dev.vibest.mobile.trial.$(echo "$team" | tr '[:upper:]' '[:lower:]')
# Xcode keeps the profile of last time and would go on with its old date. Ours alone is put aside: so the days begin anew.
for kept in "$HOME/Library/Developer/Xcode/UserData/Provisioning Profiles"/*.mobileprovision "$HOME/Library/MobileDevice/Provisioning Profiles"/*.mobileprovision; do
  if [ -f "$kept" ] && security cms -D -i "$kept" 2> /dev/null | grep -qF "<string>$team.$id</string>"; then mv "$kept" "$work/"; fi
done
say "Getting a signature from Apple, up to two minutes. If macOS asks whether codesign may use a key, type the password of this Mac and choose Always Allow."
build() {
  xcodebuild build -project "$empty" -scheme Vibest-Trial -configuration Release -destination "$1" -destination-timeout 60 \
    -derivedDataPath "$work/build" -allowProvisioningUpdates -allowProvisioningDeviceRegistration \
    DEVELOPMENT_TEAM="$team" PRODUCT_BUNDLE_IDENTIFIER="$id" > "$work/log.txt" 2>&1
}
# For this iPhone, which registers it with Apple. An Xcode older than its iOS may not offer it as a place to build for;
# then for any iPhone: that does too, once this one is registered.
if ! build "id=$udid" && { ! log_has 'Unable to find a (destination|device)|Timed out waiting for all destinations' || ! build generic/platform=iOS; }; then
  if log_has 'No Accounts?( for Team|:)|no accounts registered|Unable to log in|login details'; then
    rm -f "$work/team"
    say "Xcode is not signed in to this Apple account any more. In Xcode: Settings > Accounts, sign in again, then double-click this again."
  elif log_has 'PLA Update|License Agreement'; then
    say "Apple wants you to accept its agreement first: https://developer.apple.com/account. Then double-click this again."
  elif log_has 'maximum App ID limit|App IDs every'; then
    say "This free Apple account made 10 apps in the last 7 days. Try again in a few days."
  elif log_has 'maximum number of .*certificates|already have a current'; then
    say "This Apple account has too many certificates. In Xcode: Settings > Accounts > Manage Certificates, remove one of a Mac you no longer use, then double-click this again."
  elif log_has 'errSecInternalComponent|User interaction is not allowed'; then
    say "macOS did not let codesign use the key. Double-click this again, type the password of this Mac and choose Always Allow."
  elif log_has 'iOS [0-9.]+ is not installed'; then
    say "Xcode has no support for iPhones yet. In Xcode: Settings > Components > iOS > Get. When it is there, double-click this again."
  elif log_has 'no devices'; then
    say "Xcode $(xcode) cannot register $name (iOS $ios) with Apple. $too_old"
  else
    say "Apple gave no signature."
  fi
  echo "What Xcode said:"
  { grep -iE 'error:' "$work/log.txt" || tail -5 "$work/log.txt"; } | sort -u | head -5
  echo "All of it: $work/log.txt"
  exit 1
fi

made=$work/build/Build/Products/Release-iphoneos/Vibest-Trial.app
security cms -D -i "$made/embedded.mobileprovision" > "$work/profile.plist" 2> /dev/null || true
grep -qF "$udid" "$work/profile.plist" || stop "Xcode $(xcode) could not register $name (iOS $ios) with Apple. $too_old"
rm -rf "$work/app"
ditto -x -k "$trial/phone/vibest-unsigned.ipa" "$work/app"
app=$work/app/Payload/Vibest.app
xattr -cr "$app"
plutil -replace CFBundleIdentifier -string "$id" "$app/Info.plist"
cp "$made/embedded.mobileprovision" "$app/"
codesign -d --entitlements "$work/entitlements.plist" --xml "$made" 2> /dev/null
(cd "$work" && codesign -d --extract-certificates=certificate "$made" 2> /dev/null)
identity=$(shasum -a 1 "$work/certificate0" | cut -d ' ' -f 1)
sign "$identity" "$work/entitlements.plist" || stop "The app could not be signed: $(tail -1 "$work/log.txt")"

# 4. On the iPhone.
say "Putting Vibest on $name. Keep it unlocked ..."
until xcrun devicectl device install app --device "$udid" "$app" > "$work/log.txt" 2>&1; do
  if log_has 'DeviceLocked|could not be, unlocked'; then sleep 3; continue; fi
  if log_has 'maximum number of (installed )?apps|0xe8008021'; then
    stop "A free Apple account may have 3 apps of its own on an iPhone. Delete one of those from $name, then double-click this again."
  fi
  say "The iPhone did not take the app. Unlock it, look at the cable, and double-click this again. What it said:"
  grep -iE 'error|reason' "$work/log.txt" | head -5
  exit 1
done

told=
until xcrun devicectl device process launch --terminate-existing --device "$udid" "$id" > "$work/log.txt" 2>&1; do
  if log_has 'explicitly trusted|BSErrorCodeDescription = Security'; then
    why="Vibest is on $name, but the iPhone wants to know that you trust it. On the iPhone: Settings > General > VPN & Device Management > your Apple account > Trust. This goes on by itself."
  elif log_has 'BSErrorCodeDescription = Locked|could not be, unlocked'; then
    why="Vibest is on $name. Unlock the iPhone and it opens."
  else
    say "Vibest is on $name. Tap it there to open it."
    break
  fi
  if [ "$why" != "$told" ]; then told=$why; say "$why"; fi
  sleep 3
done

ends=$(plutil -extract ExpirationDate raw "$work/profile.plist" || true)
ends=$(date -j -f %s "$(date -j -u -f %Y-%m-%dT%H:%M:%SZ "$ends" +%s 2> /dev/null)" '+%A %e %B, %H:%M' 2> /dev/null || echo "a week from now (a free account)")
say "Done. Vibest runs on $name until $ends. To renew it, at any time: connect the cable and double-click this again; what is in the app stays."
echo "Now, with Tailscale on, on the iPhone too: Connect my phone.command"
