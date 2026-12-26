#!/bin/bash
# A person upgrades Vibest on another Mac over ssh: 0.0.7 against pull request 1707. Only for a GitHub runner: it changes
# the login shell's files, starts sshd and installs Vibest in the home it runs in.
set -u
[ "${GITHUB_ACTIONS:-}" = true ] || { echo "walk.sh runs only on a GitHub runner"; exit 1; }

ME=$(id -un)
BARE=/usr/bin:/bin:/usr/sbin:/sbin
VIBEST=$HOME/.local/bin/vibest
W=$HOME/walk
LOGIN_BIN=$HOME/login-only/bin
OUT=$PWD/walk-out
mkdir -p "$W" "$LOGIN_BIN" "$OUT" "$HOME/.local/bin"
exec > >(tee "$OUT/walk.log") 2>&1

title() { printf '\n======== %s\n' "$*"; }
pi_row() { python3 -I -c '
import json,sys
d=json.load(sys.stdin); rows=d["data"] if isinstance(d,dict) else d
print("  others: "+", ".join("%s %s" % (r["harnessId"], r["status"]["type"]) for r in rows if r["harnessId"]!="pi"))
print("  pi:     "+json.dumps(next(r for r in rows if r["harnessId"]=="pi")))'; }

# ---- the person's computer -------------------------------------------------------------------------------------------
if [ "$(uname -s)" = Darwin ]; then
  SH=/bin/zsh EARLY=$HOME/.zshenv PROFILE=$HOME/.zprofile
  case "$(uname -m)" in arm64) T=darwin-arm64 ;; *) T=darwin-x64 ;; esac
  sudo chsh -s "$SH" "$ME"
else
  SH=/bin/bash EARLY=$HOME/.bashrc PROFILE=$HOME/.bash_profile T=linux-x64
fi
# Read by every shell, also the one ssh gives a plain command: where install.sh puts vibest.
echo 'export PATH="$HOME/.local/bin:$PATH"' > "$EARLY"
# Read by a login shell only. "slow": it waits 20 seconds first.
profile() {
  { [ "${1:-}" = slow ] && echo 'sleep 20'
    [ "$SH" = /bin/bash ] && echo '. "$HOME/.bashrc"'
    echo 'export PATH="$HOME/login-only/bin:$PATH"'; } > "$PROFILE"
}
profile

NODE=$(node -p process.execPath)
if [ "$(uname -s)" = Linux ]; then # the image has node where every shell finds it; a Mac's bare PATH has none
  sudo mkdir -p /opt/walk-node && sudo cp "$NODE" /opt/walk-node/node && NODE=/opt/walk-node/node
  for d in /usr/local/bin /usr/bin /bin; do sudo rm -f "$d/node"; done
fi

printf '#!/bin/bash\nTIMEFORMAT="  took %%R s"\ntime "$@"\n' > "$W/timed"; chmod +x "$W/timed"

# The stand-in for Pi answers --version and the two questions vibestd asks for its models. Opened as an agent it notes it.
cat > "$W/pi.sh" <<'EOF'
#!/bin/sh
case "$1" in
  --version) echo 1.8.0 ;;
  --mode)
    echo '{"id":"vibest-state","type":"response","data":{"model":{"provider":"walk","id":"stand-in"}}}'
    echo '{"id":"vibest-models","type":"response","data":{"models":[{"provider":"walk","id":"stand-in","name":"Stand-in","contextWindow":1000,"maxTokens":100}]}}'
    cat > /dev/null ;;
esac
EOF
cat > "$W/pi.js" <<'EOF'
#!/usr/bin/env node
const fs = require("node:fs"), args = process.argv.slice(2), walk = process.env.HOME + "/walk"
if (args[0] === "--version") console.log("1.8.0")
else if (args.includes("--mode")) {
  console.log(JSON.stringify({ id: "vibest-state", type: "response", data: { model: { provider: "walk", id: "stand-in" } } }))
  console.log(JSON.stringify({ id: "vibest-models", type: "response", data: { models: [{ provider: "walk", id: "stand-in", name: "Stand-in", contextWindow: 1000, maxTokens: 100 }] } }))
  process.stdin.resume()
} else {
  const task = args.join(" ").match(/walk-task-[a-z0-9]+/)
  if (!process.env.VIBEST_SESSION_ID) { fs.appendFileSync(walk + "/other.log", args.join(" ").slice(0, 200) + "\n"); process.exit(0) }
  fs.appendFileSync(walk + "/opened.log", (task ? task[0] : "no task") + " opened by " + process.execPath + "\n")
  if (!fs.existsSync(walk + "/root.sh"))
    fs.writeFileSync(walk + "/root.sh", Object.entries(process.env).filter(([k]) => /^(VIBEST|HC|HERDR)_|^(HOME|USER|SHELL|PATH)$/.test(k)).map(([k, v]) => "export " + k + "='" + v.replaceAll("'", "'\\''") + "'\n").join(""))
  console.log("stand-in for Pi is open")
  setInterval(() => {}, 1e6)
}
EOF
chmod +x "$W/pi.sh" "$W/pi.js"

# ---- ssh to itself ---------------------------------------------------------------------------------------------------
title "ssh to this computer"
ssh-keygen -q -t ed25519 -N '' -f "$W/key"
mkdir -p "$HOME/.ssh" && chmod 700 "$HOME/.ssh" && chmod go-w "$HOME"
cat "$W/key.pub" >> "$HOME/.ssh/authorized_keys" && chmod 600 "$HOME/.ssh/authorized_keys"
SSH() { ssh -F /dev/null -i "$W/key" -p "$PORT" -o BatchMode=yes -o ConnectTimeout=10 -o StrictHostKeyChecking=no -o UserKnownHostsFile="$W/known" -o LogLevel=ERROR "$ME@127.0.0.1" "$@" < /dev/null; }
if [ "$(uname -s)" = Darwin ]; then
  sudo launchctl enable system/com.openssh.sshd
  sudo launchctl bootstrap system /System/Library/LaunchDaemons/ssh.plist
else
  sudo systemctl start ssh
fi
sleep 3
PORT=22 WAY="ssh, the system's own sshd on port 22"
if ! SSH true; then
  PORT=2222 WAY="ssh, an sshd of its own on port 2222"
  sudo ssh-keygen -A; sudo mkdir -p /run/sshd 2> /dev/null
  sudo /usr/sbin/sshd -p 2222; sleep 2
  SSH true || WAY=none
fi
echo "way in: $WAY"

# Three ways to type a command. ssh: a plain command, no login shell. bare: env -i with nothing but the system's PATH.
over_ssh() {
  echo "\$ ssh mac '$1'"
  if [ "$WAY" = none ]; then env -i HOME="$HOME" USER="$ME" SHELL="$SH" PATH="$BARE" "$SH" -c "$1" 2>&1; else SSH "$1" 2>&1; fi
  local code=$?; [ $code = 0 ] || echo "  [exit $code]"; return $code
}
bare() { echo "\$ env -i HOME USER SHELL PATH=$BARE $*"; env -i HOME="$HOME" USER="$ME" SHELL="$SH" PATH="$BARE" "$@" 2>&1; }
RUNDIR=$([ -d "/run/user/$(id -u)" ] && echo "XDG_RUNTIME_DIR=/run/user/$(id -u)") # a Linux login has it, a Mac has none
login() { echo "\$ (login shell) $1"; env -i $RUNDIR HOME="$HOME" USER="$ME" SHELL="$SH" TERM=xterm-256color PATH="$BARE" "$SH" -lic "$1" 2>&1 < /dev/null | grep -v 'job control\|terminal process group'; }
V() { env -i HOME="$HOME" USER="$ME" SHELL="$SH" PATH="$HOME/.local/bin:$BARE" "$VIBEST" "$@"; }

over_ssh 'echo "SHELL=$SHELL"; echo "PATH=$PATH"; command -v vibest pi node || echo "no vibest, pi or node on it"'
login 'echo "SHELL=$SHELL"; echo "PATH=$PATH"; command -v node'

# ---- what the person sees --------------------------------------------------------------------------------------------
: > "$OUT/table.txt"
look() { # look <what was done>
  local pid path n row models code doctor
  pid=$(V server status | python3 -I -c 'import json,sys; d=json.load(sys.stdin); d=d.get("server",d); print(d.get("pid"), d.get("version"))')
  if [ -r "/proc/${pid% *}/environ" ]; then path=$(tr '\0' '\n' < "/proc/${pid% *}/environ" | grep '^PATH=')
  else path=$(ps eww -o command= -p "${pid% *}" | tr ' ' '\n' | grep '^PATH='); fi
  echo "vibestd (pid, version): $pid, started with $path"
  for n in 1 2 3 4 5 6 7 8 9 10; do
    row=$(V harness ls); echo "$row" | pi_row | grep '^  pi:' | grep -q '"pending"' || break; sleep 1
  done
  echo '$ vibest harness ls'; echo "$row" | pi_row
  echo '$ vibest harness models pi'; models=$(V harness models pi 2>&1); code=$?; echo "$models" | head -5 | sed 's/^/  /'; echo "  [exit $code]"
  echo '$ vibest doctor'; doctor=$(V doctor 2>&1); echo "$doctor" | sed 's/^/  /'
  # the label names the version it is about; a vibestd of another version proves nothing about it
  case "$1:$pid" in 0.0.7*:*\ 0.0.7 | 1707*:*\ 0.0.8) ;; *) echo "  WRONG vibestd: $pid"; echo "$1 | WRONG vibestd: $pid" >> "$OUT/table.txt"; return 9 ;; esac
  printf '%-58s | pi models: %-6s | doctor: %s\n' "$1" "$([ $code = 0 ] && echo found || echo LOST)" "$(echo "$doctor" | grep '^- pi:')" >> "$OUT/table.txt"
  return $code
}
starts() { # starts <label> <way> : vibestd stopped and started three times
  local i t all=""
  for i in 1 2 3; do
    V server stop > /dev/null || { all="$all not-stopped"; continue; }
    case "$2" in
      login) t=$(login "$W/timed vibest server start") ;;
      ssh) t=$(over_ssh "$W/timed vibest server start") ;;
    esac
    t=$(echo "$t" | sed -n 's/.*took \(.*\) s/\1/p'); all="$all ${t:-failed}"
  done
  printf '%-58s | seconds:%s\n' "$1" "$all" | tee -a "$OUT/times.txt"
}
install_007() {
  echo '$ curl -fsSL https://github.com/vibest-dev/vibest/releases/download/v0.0.7/install.sh | sh'
  curl -fsSL https://github.com/vibest-dev/vibest/releases/download/v0.0.7/install.sh | env -i HOME="$HOME" USER="$ME" SHELL="$SH" PATH="$BARE" sh
  V --version; [ "$(V --version)" = "vibest v0.0.7" ] || { echo "not 0.0.7"; exit 1; }
}

title "0.0.7 from its release"
install_007

title "0.0.7, case A: pi is a program in a folder only the login shell has"
cp "$W/pi.sh" "$LOGIN_BIN/pi"
login 'vibest server start'; look "0.0.7 A, started in a login shell"
bare "$W/timed" "$VIBEST" server restart --yes; look "0.0.7 A, restarted with env -i"
over_ssh "$W/timed vibest server restart --yes"; look "0.0.7 A, restarted over ssh"

title "0.0.7, case B: pi stands beside vibest, the node it needs only on the login shell's PATH"
rm "$LOGIN_BIN/pi"; cp "$W/pi.js" "$HOME/.local/bin/pi"; ln -s "$NODE" "$LOGIN_BIN/node"
login 'vibest server restart --yes'; look "0.0.7 B, started in a login shell"; B_LOGIN=$?
bare "$W/timed" "$VIBEST" server restart --yes; look "0.0.7 B, restarted with env -i"
over_ssh "$W/timed vibest server restart --yes"; look "0.0.7 B, restarted over ssh"; B_SSH=$?

title "0.0.7: how long vibestd takes to start (the command looks every 0.2 s whether it is up)"
echo "\$ $SH -lic env, what 1707 waits for at each start"; for n in 1 2 3; do env -i HOME="$HOME" USER="$ME" SHELL="$SH" PATH="$BARE" "$W/timed" "$SH" -lic env 2>&1 < /dev/null | grep took; done
starts "0.0.7, login shell" login
starts "0.0.7, over ssh" ssh

# An agent starts another one with vibest run. The stand-in opens in herdr-core but never reports to vibestd, which then
# keeps the start open and refuses to stop; so each case has a home of its own and vibestd is killed after it.
HC=$HOME/.local/bin/hc
fresh_home() {
  local pid; pid=$(V server status | python3 -I -c 'import json,sys; d=json.load(sys.stdin); print(d.get("server",d).get("pid") or "")')
  env -i $RUNDIR HOME="$HOME" PATH="$BARE" "$HC" server stop > /dev/null 2>&1
  [ -n "$pid" ] && kill -9 "$pid"; sleep 1
  rm -rf "$HOME/.vibest" "$HOME/.local/state/herdr-core" "$W/root.sh" "$W/opened.log"; touch "$W/opened.log"
}
agents() { # agents <label> <way>
  local n; fresh_home
  "$2" 'hc server start > /dev/null; vibest server start'
  for n in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do V doctor 2> /dev/null | grep '^- herdr-core.*online' && break; sleep 1; done
  login 'cd ~/project && vibest --harness pi --runtime hc --detach -- walk-task-root'
  for n in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do [ -s "$W/root.sh" ] && break; sleep 1; done
  sleep 1; cat "$W/opened.log"
  echo '$ vibest run --harness pi -- walk-task-child   (typed by that agent)'
  ( . "$W/root.sh"; cd "$HOME/project" && "$VIBEST" run --harness pi -- walk-task-child 2>&1 | cut -c1-600 | sed 's/^/  /' )
  for n in 1 2 3 4 5 6 7 8 9 10 11 12; do grep -q "walk-task-child " "$W/opened.log" && break; sleep 1; done
  if grep "walk-task-child " "$W/opened.log"; then printf '%-58s | another agent opened\n' "$1" >> "$OUT/table.txt"
  else echo "  no agent opened"; printf '%-58s | another agent did NOT open\n' "$1" >> "$OUT/table.txt"; fi
  fresh_home
}
title "0.0.7: an agent starts another one (the stand-in opens in herdr-core)"
curl -fsSL https://releases.herdr.dev/core/install.sh | env -i HOME="$HOME" USER="$ME" SHELL="$SH" PATH="$BARE" HC_VERSION=0.1.22 sh 2>&1 | tail -3
mkdir -p "$HOME/project" && git -C "$HOME/project" init -q && git -C "$HOME/project" -c user.name=walk -c user.email=walk@example.com commit -q --allow-empty -m start
agents "0.0.7 B, vibestd started in a login shell" login
agents "0.0.7 B, vibestd started over ssh" over_ssh
login 'vibest server start'

# ---- the pull request ------------------------------------------------------------------------------------------------
title "vibest upgrade over ssh: 0.0.7 to the build of pull request 1707 (called 0.0.8, offered by this computer)"
R=$W/www/releases; mkdir -p "$R/latest/download" "$R/download/v0.0.8"
cp "$HOME/pr-build/vibest-$T.tar.gz" "$R/download/v0.0.8/"
( cd "$R/download/v0.0.8" && shasum -a 256 "vibest-$T.tar.gz" | tee SHA256SUMS ); echo 0.0.8 | tee "$R/latest/download/version" > "$R/download/v0.0.8/version"
( cd "$W/www" && exec python3 -I -m http.server 8765 --bind 127.0.0.1 > "$OUT/http.log" 2>&1 ) & HTTP=$!
# on a Mac python takes some seconds before it listens
for n in $(seq 60); do curl -fs -o /dev/null http://127.0.0.1:8765/releases/latest/download/version && break; sleep 1; done; echo "the release is offered after $n s"
offer() { echo http://127.0.0.1:8765/releases > "$HOME/.local/share/vibest/releases"; }
offer
over_ssh "$W/timed vibest upgrade --yes"; look "1707 B, after vibest upgrade over ssh"; UP=$?
[ $UP = 9 ] && { echo "the upgrade did not happen, so nothing after it would be about 1707"; exit 1; }
bare "$W/timed" "$VIBEST" server restart --yes; look "1707 B, restarted with env -i"
over_ssh "$W/timed vibest server restart --yes"; look "1707 B, restarted over ssh"; AGAIN=$?

title "1707, case A"
rm "$HOME/.local/bin/pi" "$LOGIN_BIN/node"; cp "$W/pi.sh" "$LOGIN_BIN/pi"
over_ssh "$W/timed vibest server restart --yes"; look "1707 A, restarted over ssh"
rm "$LOGIN_BIN/pi"; cp "$W/pi.js" "$HOME/.local/bin/pi"; ln -s "$NODE" "$LOGIN_BIN/node"

title "1707: how long vibestd takes to start"
starts "1707, login shell" login
starts "1707, over ssh" ssh

title "1707: an agent starts another one"
agents "1707 B, vibestd started over ssh" over_ssh
login 'vibest server start'

title "1707, the login shell's profile waits 20 seconds"
shells() { ps -axo pid,ppid,etime,command | grep -E '[s]leep 20|[-]lic env' || echo "  none"; }
profile slow
over_ssh "$W/timed vibest server restart --yes"; SLOW=$?
echo "shells still there:"; shells
echo '$ vibest harness ls, the first after the start'; "$W/timed" env HOME="$HOME" "$VIBEST" harness ls > /dev/null
look "1707 B, restarted over ssh, slow profile"
grep -n 'login shell' "$HOME/.vibest/vibestd.log" | tail -3
sleep 22; echo "22 seconds later:"; shells
starts "1707, over ssh, profile waits 20 s" ssh
sleep 22; profile
look "1707 B, the same vibestd once the profile is quick again"

title "the same upgrade over ssh from a fresh 0.0.7, profile waits 20 seconds"
V server stop; rm -rf "$HOME/.vibest" "$HOME/.local/share/vibest" "$VIBEST"
install_007; offer
login 'vibest server start'; look "0.0.7 B, fresh, started in a login shell"
profile slow
over_ssh "$W/timed vibest upgrade --yes"; SLOW_UP=$?
look "1707 B, after vibest upgrade over ssh, slow profile"
profile; V server stop; kill $HTTP

# ---- result ----------------------------------------------------------------------------------------------------------
cp "$HOME/.vibest/vibestd.log" "$OUT/" 2> /dev/null
title "all together ($(uname -sm), $WAY)"
cat "$OUT/table.txt"; echo; cat "$OUT/times.txt"; echo
echo "0.0.7 finds pi from a login shell: exit $B_LOGIN (0 wanted); loses it over ssh: exit $B_SSH (not 0 wanted)"
echo "1707 after the upgrade: exit $UP; restarted over ssh: exit $AGAIN; slow profile: exit $SLOW and $SLOW_UP (0 wanted)"
sleep 1
[ $B_LOGIN = 0 ] && [ $B_SSH != 0 ] && [ $UP = 0 ] && [ $AGAIN = 0 ] && [ $SLOW = 0 ] && [ $SLOW_UP = 0 ]
