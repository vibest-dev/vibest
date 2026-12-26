set -euo pipefail
[ "$CI" = true ]
export PATH="$HOME/.local/bin:$(dirname "$(mise which node)"):$HOME/.cargo/bin:$PATH" OUT="$PWD/walk-out" WHO='grok'
mkdir -p "$OUT"
sed -e '/^npm install/d' -e '/^chmod .*node_modules/d' -e '/^ln -sf .*node_modules/c\ln -sf "$tools/grok" "$bin/"' -e '/^curl .*antigravity/d' -e 's/for name in pi opencode claude grok agy hc/for name in grok hc/' trial/programs.sh > dispatch/agents.sh
bash dispatch/agents.sh
sed 's/--prompt "Read the project"/--prompt "Dispatch notes"/g' trial/world.sh > dispatch/world.sh
cp trial/model.mjs dispatch/model.mjs
bash dispatch/world.sh kit/vibest-linux-x64.tar.gz
. "$HOME/.agents-env"
cd "$HOME/shop"
for topic in Labels Sacks Train Road Ferry Tax Rates Pack Desk; do
  timeout 25 vibest api session.launch --runtime hc --harness grok --prompt "$topic cutoff" >/dev/null || echo "$topic failed"
done
sleep 10
vibest ls > "$OUT/ten.json"
jq -r '.data[]|[.sessionId,.title,.state,.execution.outcome]|@tsv' "$OUT/ten.json"
