# place.sh <folder of the trial> <files>: puts the programs of a set into the folder of the trial, a new one or one that is
# there. What was done in it stays: only the programs, the scripts and the phone apps change, the old programs go to ~/Backups.
set -eu
trial=$1; files=$2; data=$trial/data; new=$trial/new
app="parts/Vibest Trial.app"
if pgrep -f "^$trial/(app|parts)/" > /dev/null; then echo "The trial runs: nothing changed. Stop.command ends it."; exit 3; fi
mkdir -p "$new/app" "$new/phone" "$trial/parts" "$trial/phone" "$trial/Android"
tar -xzf "$files/vibest-darwin-arm64.tar.gz" -C "$new/app"
ditto -x -k "$files/vibest-desktop-macos-aarch64.app.zip" "$new"
ditto -x -k "$files/vibest-simulator.zip" "$new/phone"
plist="$new/Vibest.app/Contents/Info.plist"
b=/usr/libexec/PlistBuddy
$b -c "Set :CFBundleIdentifier dev.vibest.desktop.trial" -c "Set :CFBundleName Vibest Trial" -c "Set :CFBundleDisplayName Vibest Trial" -c "Add :LSEnvironment dict" "$plist"
put() { $b -c "Add :LSEnvironment:$1 string $2" "$plist"; }
put VIBEST_HOME "$data/vibest"; put HC_SESSION vibest-trial; put ZDOTDIR "$data/zsh"; put SHELL /bin/zsh
put XDG_STATE_HOME "$data/state"; put XDG_RUNTIME_DIR "$data/run"; put XDG_CONFIG_HOME "$data/config"
codesign --force -s - "$new/Vibest.app" 2>&1
if [ -e "$trial/app" ]; then
  old=$HOME/Backups/vibest-trial-$(date +%Y%m%d-%H%M%S)
  mkdir -p "$old"
  for each in app "$app" phone/Vibest.app; do
    if [ -e "$trial/$each" ]; then mv "$trial/$each" "$old/"; fi
  done
  echo "The programs before: $old"
fi
mv "$new/app" "$trial/app"
mv "$new/Vibest.app" "$trial/$app"
mv "$new/phone/Vibest.app" "$trial/phone/"
rmdir "$new/phone" "$new"
cp "$files"/parts/*.sh "$trial/parts/"
for f in "$files"/*.command; do install -m 755 "$f" "$trial/"; done
if [ -f "$files/vibest-unsigned.ipa" ]; then cp "$files/vibest-unsigned.ipa" "$trial/phone/"; fi
if [ -f "$files/vibest.apk" ]; then cp "$files/vibest.apk" "$trial/Android/"; fi
cp "$files/show.md" "$trial/Read me first.md"
/bin/sh "$trial/parts/prepare.sh"
codesign --verify --strict "$trial/$app" && echo signed
"$trial/app/bin/vibest" --version
ls -la "$trial" "$trial/parts" "$trial/data/tools"; du -sh "$trial"
