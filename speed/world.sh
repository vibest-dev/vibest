#!/bin/bash
# world.sh: a world of its own in /tmp/dg/op: three projects, three sessions of a made-up model, a file and a diff of 5,000
# lines; and each app opened for the first time.
. /tmp/speed/lib.sh
cd "$REPO"; awake; two
# Now and then Pi still ends when the world is closed after it was made; then it is made once more.
bun acceptance/src/main.ts seed op || { sleep 20; bun acceptance/src/main.ts seed op; } || { echo "FAILED seed"; exit 1; }
( cd "$REPO"; nohup bun -e 'import { Slot } from "./acceptance/src/slot.ts"
const slot = new Slot("op")
await slot.fixtureRepository("market", "# market\n")
await slot.fixtureRepository("small", "# small\n")
await slot.liveModel()
await slot.start()
console.log("ready")
setInterval(() => {}, 1e9)' > $K/model.log 2>&1 < /dev/null & )
for i in $(seq 60); do grep -q ready $K/model.log && break; sleep 1; done; cat $K/model.log
python3 -I - <<'EOF'
import os, subprocess
repos = "/tmp/dg/op/work/repos/"
def code(lines, word):
    return "".join("export const %s%d = (total: number, items: string[]) => items.length * %d + total // line %d\n" % (word, n, n, n) for n in range(lines))
def commit(repo):
    who = ["-c", "user.name=acceptance", "-c", "user.email=acceptance@vibest.invalid"]
    subprocess.run(["git", "add", "-A"], cwd=repos + repo, check=True)
    subprocess.run(["git", *who, "commit", "-qm", "More code"], cwd=repos + repo, check=True)
os.makedirs(repos + "shop/src"); open(repos + "shop/src/big.ts", "w").write(code(5000, "value")); commit("shop")
os.makedirs(repos + "docs/src")
for n in range(10): open(repos + "docs/src/part%d.ts" % n, "w").write(code(250, "before"))
commit("docs")
for n in range(10): open(repos + "docs/src/part%d.ts" % n, "w").write(code(250, "after"))
os.makedirs(repos + "small/src")
def small(word):
    open(repos + "small/src/one.ts", "w").write(code(100, "same") + code(100, word) + code(100, "end"))
small("before"); commit("small"); small("after")
EOF
slot repos/market vibest project add > /dev/null; slot repos/small vibest project add > /dev/null
slot . env > $K/env
slot repos/shop vibest project ls > $K/projects.json
python3 -I - > $K/ids <<'EOF'
import json, os
all = {p["directory"].split("/")[-1]: p for p in json.load(open("/tmp/speed/projects.json"))["data"]}
print("REPOS=" + os.path.dirname(all["shop"]["directory"]))
print("ENVIRONMENT=" + json.load(open("/tmp/dg/op/work/vibest/identity.json"))["id"])
for name in ("shop", "docs", "market", "small"): print(name.upper() + "=" + all[name]["projectId"])
EOF
cat $K/ids; . $K/ids
for repo in shop shop docs; do
  id=$(slot repos/$repo vibest --harness pi --runtime hc --detach | grep -oE 'ses_[0-9A-Za-z]{26}' | head -n 1); sleep 3
  slot repos/$repo vibest send "$id" -- "Say ok." > /dev/null; echo "$repo $id"; done
echo '{"font":"Geist Mono","font_size":14,"font_weight":400,"appearance":"light","updates":"off","theme":{"light":"vibest-light","dark":"vibest-dark"}}' > $WORK/herdr-app/settings.json
mkdir -p $WORK/vibest/desktop; echo '{"colorMode":"light"}' > $WORK/vibest/desktop/settings.json
preset market hidden
for a in vibest herdr; do echo "$a, opened for the first time on this machine:"; speed start "$(app_of $a)" $K/env $X $Y $WD $HT; pid=$(of $a); front "$pid"; speed window "$pid"; shot first-$a; shut; done
# The Herdr app takes the keys of our layout over when it is opened this way and has none.
mv $WORK/herdr-app/keys.json $K/keys.old; bun acceptance/src/main.ts start op --app; sleep 5; shut
# What stands here now are the terminals of the sessions; everything else is ended between two measurements.
echo "SESSIONS=\"$(plain | tr '\n' ' ')\"" >> $K/ids; tail -n 1 $K/ids
echo "WORLD DONE"
