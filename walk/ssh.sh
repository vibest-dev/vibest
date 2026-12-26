#!/bin/bash
# Act 3: Pi installed with nvm; Vibest is upgraded from another computer with "ssh <this one> 'vibest upgrade --yes'", so in a
# shell that reads no login files. Real Pi, scripted model.
set -u
title() { printf '\n======== %s\n' "$*"; }
FAIL=0
check() { if [ "$2" = 0 ]; then echo "OK    $1"; else echo "WRONG $1"; FAIL=$((FAIL+1)); fi; }
S=/tmp/walk-ssh; mkdir -p "$S"
ssh-keygen -q -t ed25519 -N '' -f "$S/key"
if [ "$(uname -s)" = Darwin ]; then
  P=$(id -un) PH=$HOME LOGIN="zsh -lic" RC=$HOME/.zshrc
  sudo chsh -s /bin/zsh "$P"; mkdir -p "$S/before"; for f in .zshrc .zprofile .zshenv .nvm .vibest; do [ -e "$HOME/$f" ] && mv "$HOME/$f" "$S/before/"; done
  touch "$RC"; echo 'export PATH="$HOME/.local/bin:$PATH"' > "$HOME/.zshenv"
  sudo launchctl enable system/com.openssh.sshd; sudo launchctl bootstrap system /System/Library/LaunchDaemons/ssh.plist
else
  P=pat PH=/home/pat LOGIN="bash -lic" RC=/home/pat/.bashrc
  # Ubuntu's own file: the runner's names folders of its own user for everybody.
  echo 'PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/usr/games:/usr/local/games:/snap/bin"' | sudo tee /etc/environment > /dev/null
  sudo useradd -m -k /dev/null -s /bin/bash pat; sudo chmod 755 /home/pat
  printf 'if [ -n "$BASH_VERSION" ]; then . "$HOME/.bashrc"; fi\nif [ -d "$HOME/.local/bin" ]; then PATH="$HOME/.local/bin:$PATH"; fi\n' | sudo -u pat tee /home/pat/.profile > /dev/null
  printf 'export PATH="$HOME/.local/bin:$PATH"\n# If not running interactively, do nothing\ncase $- in *i*) ;; *) return;; esac\n' | sudo -u pat tee /home/pat/.bashrc > /dev/null
  sudo loginctl enable-linger pat # someone is signed in at the computer
  sudo systemctl start ssh
  sudo mkdir -p /opt/walk-node; for n in node npm npx; do for d in /usr/local/bin /usr/bin; do [ -e "$d/$n" ] && sudo mv "$d/$n" "/opt/walk-node/$n"; done; done
fi
sudo -u "$P" mkdir -p "$PH/.ssh" && sudo -u "$P" tee -a "$PH/.ssh/authorized_keys" < "$S/key.pub" > /dev/null
sudo -u "$P" chmod 700 "$PH/.ssh"; sudo -u "$P" chmod 600 "$PH/.ssh/authorized_keys"; sudo chmod go-w "$PH"
sleep 3
raw() { ssh -F /dev/null -i "$S/key" -p "$PORT" -o BatchMode=yes -o ConnectTimeout=10 -o StrictHostKeyChecking=no -o UserKnownHostsFile="$S/known" -o LogLevel=ERROR "$P@127.0.0.1" "$@" < /dev/null 2>&1; }
PORT=22; if ! raw true; then PORT=2222; sudo ssh-keygen -A; sudo mkdir -p /run/sshd 2> /dev/null; sudo /usr/sbin/sshd -p 2222; sleep 2; raw true || { echo "no way in with ssh"; exit 1; }; fi
echo "ssh on port $PORT, user $P"
# far: typed on another computer. here: typed in a terminal of this one.
far() { echo "\$ ssh sam-mac '$1'"; raw "$1"; local c=$?; echo "  [exit $c]"; return $c; }
here() { echo "\$ $1"; raw "$LOGIN $(printf '%q' "$1")" | grep -v 'job control\|terminal process group'; local c=${PIPESTATUS[0]}; echo "  [exit $c]"; return $c; }

title "the computer: nvm, Pi, a project"
here 'curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash | tail -3'
here 'nvm install 24 > /dev/null 2>&1; npm install -g --silent --no-audit --no-fund @earendil-works/pi-coding-agent@1.10.0; command -v node pi; pi --version'
{ echo 'export PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1'; } | sudo -u "$P" tee -a "$RC" > /dev/null
sudo -u "$P" mkdir -p "$PH/.pi/agent"; sudo cp "$WALK_HOME/.pi/agent/models.json" "$WALK_HOME/.pi/agent/settings.json" "$PH/.pi/agent/"; sudo chown -R "$P" "$PH/.pi"
here 'git config --global user.name "Pat Fern"; git config --global user.email pat@fernway.example; mkdir -p ~/shop && cd ~/shop && git init -q && echo "# Shop" > README.md && git add -A && git commit -qm "The shop" && git log --oneline'
far 'echo "PATH=$PATH"; command -v node pi vibest || echo "no node, pi or vibest here"'

title "0.0.7, in a terminal of this computer"
here 'curl -fsSL https://github.com/vibest-dev/vibest/releases/latest/download/install.sh | sh'
here 'curl -fsSL https://releases.herdr.dev/core/install.sh | HC_VERSION=0.1.22 sh | tail -2; ~/.local/bin/hc server start | tail -1'
here 'cd ~/shop && vibest --harness pi --runtime hc --detach -- "Say hello from the kitchen."'
said() { local n; for n in $(seq 40); do raw "cd ~/shop && ~/.local/bin/vibest result $1 2>/dev/null || true" | grep -q "$2" && return 0; sleep 1.5; done; return 1; }
first() { raw "cd ~/shop && ~/.local/bin/vibest ls" | python3 -I -c 'import json,sys; d=json.load(sys.stdin)["data"]; print(d[int(sys.argv[1])]["sessionId"])' "$1"; }
A=$(first 0); said "$A" "Hello from the kitchen"; check "Pi answers on 0.0.7" $?
VB='~/.local/bin/vibest'
rows() { python3 -I -c 'import json,sys
for r in json.load(sys.stdin)["data"]: print("  ", r["harnessId"], json.dumps(r["status"]))'; }
looks() { for n in 1 2 3 4 5 6 7 8; do raw "$VB harness ls" > "$S/rows"; grep -q '"pending"' "$S/rows" || break; sleep 1; done; echo '$ vibest harness ls'; rows < "$S/rows" || cat "$S/rows"; far "$VB harness models pi | head -c 400"; }
looks

title "0.0.7, its service started again over ssh, pi beside vibest (the fault of before)"
here 'ln -s "$(command -v pi)" ~/.local/bin/pi; ls -l ~/.local/bin | cut -c1-160'
far "$VB server restart --yes"
looks; far "cd ~/shop && $VB --harness pi --runtime hc --detach -- 'Say hello from the cellar.'"
B=$(raw "cd ~/shop && $VB ls" | python3 -I -c 'import json,sys; print(max(json.load(sys.stdin)["data"], key=lambda s: s["createdAt"])["sessionId"])')
if [ "$B" != "$A" ] && said "$B" "Hello from the cellar"; then echo "      on 0.0.7 an agent opened over ssh"; else echo "      on 0.0.7 no agent opened over ssh"; fi

title "act 3: vibest upgrade over ssh"
echo http://127.0.0.1:8765/releases | sudo -u "$P" tee "$PH/.local/share/vibest/releases" > /dev/null
far "$VB upgrade --yes"; check "the upgrade ends well" $?
sleep 6
far "$VB --version; $VB status | head -c 300"
raw "$VB --version" | grep -q 0.0.8; check "it is 0.0.8" $?
looks
raw "$VB harness models pi" | grep -q '"local"'; check "the new service finds Pi and its model" $?
far "$VB doctor"
far "cd ~/shop && $VB send $A -- 'Say hello from the garden.'"
said "$A" "Hello from the garden"; check "the agent of before answers" $?
far "cd ~/shop && $VB --harness pi --runtime hc --detach -- 'Say hello from the pond.'"
sleep 3
C=$(raw "cd ~/shop && $VB ls" | python3 -I -c 'import json,sys; print(max(json.load(sys.stdin)["data"], key=lambda s: s["createdAt"])["sessionId"])')
said "$C" "Hello from the pond"; check "a new agent opens and answers" $?
title "act 3: the same with pi only in the folder of nvm"
far 'mv ~/.local/bin/pi ~/pi-link; command -v pi || echo "no pi here"'
far "$VB server restart --yes"; looks
raw "$VB harness models pi" | grep -q '"local"'; check "Pi is found there too" $?
far "cd ~/shop && $VB send $A -- 'Say hello from the roof.'"
said "$A" "Hello from the roof"; check "and the agent answers" $?
sudo cp "$PH/.vibest/vibestd.log" "$WALK_OUT/vibestd-ssh.log" 2> /dev/null && sudo chown "$(id -un)" "$WALK_OUT/vibestd-ssh.log"
if [ "$(uname -s)" = Linux ]; then for n in node npm npx; do [ -e "/opt/walk-node/$n" ] && sudo mv "/opt/walk-node/$n" "/usr/local/bin/$n"; done; fi
title "end, $FAIL wrong"
