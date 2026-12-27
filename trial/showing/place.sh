# place.sh <folder> <files>: puts the programs of a set into a folder of its own, a new one or one that is there. Never the
# folder Vibest-trial: a home that knows phones through Tailscale does not open with this Vibest. What was done in it stays:
# only the programs, the scripts and the phone app change, the old programs go to ~/Backups.
set -eu
trial=$1; files=$2; data=$trial/data; new=$trial/new
app="parts/Vibest Phone.app"
if pgrep -f "^$trial/(app|parts)/" > /dev/null; then echo "The trial runs: nothing changed. Stop.command ends it."; exit 3; fi
if grep -qs "device add" "$trial/parts/connect.sh"; then echo "This is the folder of the trial with Tailscale: take another one."; exit 4; fi
mkdir -p "$new/app" "$trial/parts" "$trial/Android"
tar -xzf "$files/vibest-darwin-arm64.tar.gz" -C "$new/app"
ditto -x -k "$files/vibest-desktop-macos-aarch64.app.zip" "$new"
plist="$new/Vibest.app/Contents/Info.plist"
b=/usr/libexec/PlistBuddy
$b -c "Set :CFBundleIdentifier dev.vibest.desktop.phone" -c "Set :CFBundleName Vibest Phone" -c "Set :CFBundleDisplayName Vibest Phone" -c "Add :LSEnvironment dict" "$plist"
put() { $b -c "Add :LSEnvironment:$1 string $2" "$plist"; }
put VIBEST_HOME "$data/vibest"; put HC_SESSION vibest-phone; put ZDOTDIR "$data/zsh"; put SHELL /bin/zsh
put XDG_STATE_HOME "$data/state"; put XDG_RUNTIME_DIR "$data/run"; put XDG_CONFIG_HOME "$data/config"
codesign --force -s - "$new/Vibest.app" 2>&1
if [ -e "$trial/app" ]; then
  old=$HOME/Backups/vibest-phone-$(date +%Y%m%d-%H%M%S)
  mkdir -p "$old"
  for each in app "$app"; do
    if [ -e "$trial/$each" ]; then mv "$trial/$each" "$old/"; fi
  done
  echo "The programs before: $old"
fi
mv "$new/app" "$trial/app"
mv "$new/Vibest.app" "$trial/$app"
rmdir "$new"
cp "$files"/parts/*.sh "$trial/parts/"
for f in "$files"/*.command; do install -m 755 "$f" "$trial/"; done
cp "$files/vibest.apk" "$trial/Android/"
cp "$files/show.md" "$trial/Read me first.md"
/bin/sh "$trial/parts/prepare.sh"
codesign --verify --strict "$trial/$app" && echo signed
"$trial/app/bin/vibest" --version
ls -la "$trial" "$trial/parts" "$trial/data/tools"; du -sh "$trial"
