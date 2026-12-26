#!/bin/bash
set -euo pipefail
[ "$GITHUB_ACTIONS" = true ]
root=$PWD
mkdir -p walk-out kit/trial
export QUESTION="$(grep -m1 '^Use Vibest to start two agents' README.md)"
export PATH="$(dirname "$(mise which node)"):$(dirname "$(mise which bun)"):$HOME/.cargo/bin:$PATH"
npm install --prefix "$RUNNER_TEMP/agents" --no-audit --no-fund @earendil-works/pi-coding-agent@1.10.0
tar -xzf kit/vibest-linux-x64.tar.gz -C kit/trial
sed '/^const ASKS = \[$/r bookshop/answers.js' trial/model.mjs | sed '/^const next = (all) => {/a  if (all.some(m => m.role === "user" && /Layout found hours.txt/.test(text(m))) && all.some(m => m.role === "user" && /Checks found the command/.test(text(m)))) return {say:"Bookshop summary: hours.txt opens at 09:00. Run make check. No build needed."}' > bookshop/model.mjs
MODEL_LOG="$root/walk-out/model.log" node bookshop/model.mjs > "$root/walk-out/model.txt" 2>&1 &
for version in readme trial; do
  (
    export HOME="$RUNNER_TEMP/$version" OUT="$root/walk-out/$version" XDG_RUNTIME_DIR="$RUNNER_TEMP/xdg-$version"
    export PATH="$HOME/.local/bin:$PATH" PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1
    mkdir -p "$OUT" "$HOME/.pi/agent" "$HOME/.local/bin" "$HOME/bookshop" "$XDG_RUNTIME_DIR"
    chmod 700 "$XDG_RUNTIME_DIR"
    ln -s "$RUNNER_TEMP/agents/node_modules/.bin/pi" "$HOME/.local/bin/pi"
    sed -n '20p;22,27p' trial/world.sh > "$HOME/pi.sh"
    . "$HOME/pi.sh"
    printf 'export PATH="%s" PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1
' "$PATH" > "$HOME/.profile"
    cp "$HOME/.profile" "$HOME/.bashrc"
    git config --global user.name Bookshop
    git config --global user.email shop@example.org
    cd "$HOME/bookshop"
    git init -q -b main
    echo 'Opening hours for the bookshop. No build. Run make check to verify the hours.' > README.md
    echo 09:00 > hours.txt
    printf 'check:
	grep -q 09:00 hours.txt
' > Makefile
    git add . && git commit -qm 'Opening hours'
    if [ "$version" = readme ]; then
      timeout 90 script -qec 'time bash -c "curl -fsSL https://github.com/vibest-dev/vibest/releases/latest/download/install.sh | sh"' "$OUT/install.txt"
    else
      ln -s "$root/kit/trial/bin/vibest" "$HOME/.local/bin/vibest"
    fi
    script -qec 'vibest --version; pi --version' "$OUT/version.txt"
    python3 "$root/bookshop/terminal.py"
    if grep -q 'Forbidden:' "$root/walk-out/model.log"; then exit 1; fi
    timeout 32 script -qec 'stty cols 100; time vibest ls; time vibest doctor' "$OUT/inspect.txt" || true
    timeout 80 python3 "$root/bookshop/desk.py" desktop || true
    timeout 20 script -qec 'stty cols 100; time vibest device add' "$OUT/phone.txt" || true
    timeout 10 hc server stop || true
    timeout 10 vibest server stop || true
  )
done
touch walk-out/model.log
jq -r '[.at,.last,.text,(.step|tojson)] | @tsv' walk-out/model.log > walk-out/inputs.txt
rm -f walk-out/model.log
