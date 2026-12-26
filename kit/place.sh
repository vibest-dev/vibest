# place.sh <folder of the trial> <files>: a new folder from the files of a set; or, on a folder that is there, only its
# scripts and the place of the app, while what runs goes on.
set -eu
trial=$1; files=$2; data=$trial/data
app="$trial/parts/Vibest Trial.app"
if [ ! -e "$trial" ]; then
  mkdir -p "$trial/app" "$trial/parts" "$trial/phone"
  tar -xzf "$files/vibest-darwin-arm64.tar.gz" -C "$trial/app"
  ditto -x -k "$files/vibest-desktop-macos-aarch64.app.zip" "$files/x"
  mv "$files/x/Vibest.app" "$app"
  ditto -x -k "$files/vibest-simulator.zip" "$trial/phone"
  plist="$app/Contents/Info.plist"
  b=/usr/libexec/PlistBuddy
  $b -c "Set :CFBundleIdentifier dev.vibest.desktop.trial" -c "Set :CFBundleName Vibest Trial" -c "Set :CFBundleDisplayName Vibest Trial" -c "Add :LSEnvironment dict" "$plist"
  put() { $b -c "Add :LSEnvironment:$1 string $2" "$plist"; }
  put VIBEST_HOME "$data/vibest"; put HC_SESSION vibest-trial; put ZDOTDIR "$data/zsh"; put SHELL /bin/zsh
  put XDG_STATE_HOME "$data/state"; put XDG_RUNTIME_DIR "$data/run"; put XDG_CONFIG_HOME "$data/config"
  codesign --force -s - "$app" 2>&1
elif [ -d "$trial/Vibest Trial.app" ]; then
  mv "$trial/Vibest Trial.app" "$app"
fi
cp "$files"/parts/*.sh "$trial/parts/"
for f in "$files"/*.command; do install -m 755 "$f" "$trial/"; done
if [ -f "$files/vibest-unsigned.ipa" ]; then cp "$files/vibest-unsigned.ipa" "$trial/phone/"; fi
if [ -f "$files/vibest.apk" ]; then mkdir -p "$trial/Android"; cp "$files/vibest.apk" "$trial/Android/"; fi
cp "$files/show.md" "$trial/Read me first.md"
/bin/sh "$trial/parts/prepare.sh"
codesign --verify --strict "$app" && echo signed
"$trial/app/bin/vibest" --version
ls -la "$trial" "$trial/parts" "$trial/data/tools"; du -sh "$trial"
