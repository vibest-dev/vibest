# What Start and Stop share: everything of the trial lives in its own folder. Only HOME stays, for the sign-ins of
# Claude Code, Pi and Grok Build. Nothing of the installed Vibest or of its terminals gets in.
trial=$(cd "$(dirname "$0")/.." && pwd -P)
data=$trial/data
umask 077
for name in $(env | sed -nE 's/^((VIBEST|HC|HERDR|REX)_[A-Z0-9_]*)=.*/\1/p'); do
  unset "$name"
done
unset BASH_ENV ENV
theirs=$PATH:$HOME/.local/bin:$HOME/.bun/bin:/opt/homebrew/bin

# The client opened by its icon has the same values from its Info.plist (LSEnvironment), except PATH and TMPDIR, which
# macOS keeps to itself: prepare.sh writes the PATH into .zshrc for that.
export VIBEST_HOME="$data/vibest" TMPDIR="$data/tmp" HC_SESSION=vibest-trial
export XDG_STATE_HOME="$data/state" XDG_RUNTIME_DIR="$data/run" XDG_CONFIG_HOME="$data/config"
export ZDOTDIR="$data/zsh" SHELL=/bin/zsh
# The Tailscale app answers a command only with this, else it opens its window.
export TAILSCALE_BE_CLI=1
export PATH="$trial/app/bin:$data/tools:/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin"
client="$trial/parts/Vibest Trial.app"
# After this the vibest of this folder serves it. One of another folder that does is ended first, for one of the same
# version would be kept; agents and terminals go on.
serve() {
  own="$trial/app/bin/vibest" file="$VIBEST_HOME/vibestd.json"
  serves() { plutil -extract command.0 raw -o - "$file" 2> /dev/null; }
  if [ -S "$VIBEST_HOME/vibest.sock" ] && [ "$(serves)" != "$own" ]; then
    echo "Another Vibest served this folder and ends here: $(serves)"
    "$own" server stop
  fi
  "$own" server start
  [ "$(serves)" = "$own" ] || { echo "The wrong Vibest serves this folder: $(serves)" >&2; exit 1; }
}
client_pid() { pgrep -f "^$trial/.*Vibest Trial.app/Contents/MacOS/vibest-desktop" || true; }
