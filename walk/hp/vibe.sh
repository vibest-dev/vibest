#!/bin/bash
. "$(dirname "$0")/common.sh"
H=vibe
curl -LsSf https://astral.sh/uv/install.sh | sh >/dev/null 2>&1
uv python install 3.12 >/dev/null 2>&1
uv tool install --python 3.12 "mistral-vibe==3.2.10" 2>&1 | tail -1
vibe --version
mkdir -p ~/.vibe
cat > ~/.vibe/config.toml <<END
active_model = "fake"
enable_telemetry = false
enable_model_catalog = false
enable_builtin_models = false
enable_auto_update = false
enable_update_checks = false

[[providers]]
name = "fake"
api_base = "http://127.0.0.1:8931/v1"
api_key_env_var = "VIBE_FAKE_KEY"
api_style = "openai"
backend = "generic"
emits_finish_reason = true

[[models]]
name = "fake-1"
provider = "fake"
alias = "fake"
temperature = 0.0
input_price = 0.0
output_price = 0.0
END
echo 'VIBE_FAKE_KEY=local-fake-key' > ~/.vibe/.env
printf '# my own hook\n[[hooks]]\nname = "mine"\ntype = "post_tool"\ncommand = "true"\n' > ~/.vibe/hooks.toml
cp ~/.vibe/hooks.toml "$OUT/hooks-before.toml"; cp ~/.vibe/config.toml "$OUT/config-before.toml"
PYTHONPATH=$kit/vibe nohup python3 "$kit/vibe/model.py" > "$OUT/model.out" 2>&1 < /dev/null &
shop
say "before the setup"; entry
say "without a terminal"; vibest harness setup vibe < /dev/null 2>&1 | cat; ls -la ~/.vibe/plugins 2>&1
say "setup answered with Enter"; python3 "$kit/answer.py" "" vibest harness setup vibe; ls -la ~/.vibe/plugins 2>&1
say "something else stands there"
mkdir -p ~/.vibe/plugins/vibest && echo theirs > ~/.vibe/plugins/vibest/mine
vibest harness setup vibe 2>&1 | cat; entry; ls ~/.vibe/plugins/vibest
mv ~/.vibe/plugins/vibest ~/theirs-vibest
say "setup answered yes"; python3 "$kit/answer.py" y vibest harness setup vibe
ls -la ~/.vibe/plugins ~/.vibest/harness; find -L ~/.vibe/plugins/vibest -type f; entry
vibest harness setup vibe
session
say "the guard and the hooks"
grep -c . "$OUT/model.out"; tail -20 "$OUT/model.out"
cmp "$OUT/hooks-before.toml" ~/.vibe/hooks.toml && echo "hooks.toml: unchanged"
diff "$OUT/config-before.toml" ~/.vibe/config.toml && echo "config.toml: unchanged"
cp ~/.vibest/vibestd.log "$OUT/" 2>/dev/null
