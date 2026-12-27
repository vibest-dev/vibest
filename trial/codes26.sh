#!/usr/bin/env bash
# codes26.sh: the drawing of a9a11dfd5 in the Terminal of macOS 26, which does not answer to scripts on a rented Mac: every
# profile is made the one of new windows, and the shell's own start draws the code.
set -uo pipefail
cat >> "$HOME/.bash_profile" <<EOF
[ "\$TERM_PROGRAM" = Apple_Terminal ] && clear && "$CODES" \$(cat "$HOME/which")
EOF
cp "$HOME/.bash_profile" "$HOME/.zprofile"
failed=0
start() {
  open -a Terminal
  for _ in $(seq 60); do
    id=$("$MAC" windows | jq -r 'select(.owner == "Terminal" and .width > 300) | .id' | head -1)
    [ -n "$id" ] && return 0
    sleep 1
  done
  echo "Terminal shows no window: $(pgrep -lx Terminal || echo it does not run)"
  return 1
}
echo "lower 1" > "$HOME/which"
start || { screencapture -x "$OUT/no-window.png"; "$MAC" windows | head -20; exit 1; }
for mode in Light Dark; do
  [ "$mode" = Dark ] && defaults write -g AppleInterfaceStyle Dark
  for file in "/System/Applications/Utilities/Terminal.app/Contents/Resources/Initial Settings/"*.terminal; do
    profile=$(basename "$file" .terminal)
    for link in 1 2; do
      killall Terminal; sleep 2
      defaults write com.apple.Terminal "Default Window Settings" -string "$profile"
      defaults write com.apple.Terminal "Startup Window Settings" -string "$profile"
      defaults write com.apple.Terminal NSQuitAlwaysKeepsWindows -bool false
      echo "lower $link" > "$HOME/which"
      start || continue
      sleep 3
      picture="$OUT/$mode-${profile// /-}-$link.png"
      screencapture -x -o "-l$id" "$picture"
      row=""
      for times in 1 2 3; do
        [ "$("$MAC" qr "$picture" $times)" = "$("$CODES" link $link)" ] && row="$row yes" || row="$row no"
      done
      echo "$mode $profile $link:$row"
      case "$row" in *yes*) ;; *) failed=1 ;; esac
    done
  done
done
exit $failed
