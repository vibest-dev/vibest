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

# The client opened from the Finder has the same values in its Info.plist (LSEnvironment).
export VIBEST_HOME="$data/vibest" TMPDIR="$data/tmp" HC_SESSION=vibest-trial
export XDG_STATE_HOME="$data/state" XDG_RUNTIME_DIR="$data/run" XDG_CONFIG_HOME="$data/config"
export ZDOTDIR="$data/zsh" SHELL=/bin/zsh
export PATH="$trial/app/bin:$data/tools:/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin"
client="$trial/Vibest Trial.app"
client_pid() { pgrep -f "^$client/Contents/MacOS/vibest-desktop" || true; }
