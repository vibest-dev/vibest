set -eu
trial=$1; files=$2; data=$trial/data
[ ! -e "$trial" ] || { echo "$trial is there already"; exit 1; }
mkdir -p "$trial/app" "$trial/parts" "$trial/phone"
tar -xzf "$files/vibest-darwin-arm64.tar.gz" -C "$trial/app"
ditto -x -k "$files/vibest-desktop-macos-aarch64.app.zip" "$files/x"
mv "$files/x/Vibest.app" "$trial/Vibest Trial.app"
ditto -x -k "$files/vibest-simulator.zip" "$trial/phone"
for f in start stop phone env; do cp "$files/parts/$f.sh" "$trial/parts/"; done
for f in Start Phone Stop; do install -m 755 "$files/$f.command" "$trial/$f.command"; done
cp "$files/show.md" "$trial/Read me first.md" 2>/dev/null || true
plist="$trial/Vibest Trial.app/Contents/Info.plist"
b=/usr/libexec/PlistBuddy
$b -c "Set :CFBundleIdentifier dev.vibest.desktop.trial" -c "Set :CFBundleName Vibest Trial" -c "Set :CFBundleDisplayName Vibest Trial" -c "Add :LSEnvironment dict" "$plist"
put() { $b -c "Add :LSEnvironment:$1 string $2" "$plist"; }
put VIBEST_HOME "$data/vibest"; put TMPDIR "$data/tmp"; put HC_SESSION vibest-trial
put XDG_STATE_HOME "$data/state"; put XDG_RUNTIME_DIR "$data/run"; put XDG_CONFIG_HOME "$data/config"
put ZDOTDIR "$data/zsh"; put SHELL /bin/zsh
put PATH "$trial/app/bin:$data/tools:/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin"
[ -z "${TRIAL_HOME:-}" ] || put HOME "$TRIAL_HOME"
codesign --force -s - "$trial/Vibest Trial.app" 2>&1
codesign --verify --strict "$trial/Vibest Trial.app" && echo signed
"$trial/app/bin/vibest" --version
ls -la "$trial" "$trial/phone"; du -sh "$trial"
