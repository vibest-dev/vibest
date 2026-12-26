#!/usr/bin/env bash
set -uo pipefail
mkdir -p out
adb install -r app/vibest.apk
adb shell wm size 720x1280
adb shell wm density 320
shot() { adb exec-out screencap -p > "out/$1.png"; }
field() {
  adb shell uiautomator dump /sdcard/ui.xml > /dev/null
  adb pull /sdcard/ui.xml "out/$1.xml" > /dev/null
  python3 - "out/$1.xml" "$1" "$2" <<'PY'
import sys, xml.etree.ElementTree as tree
path, name, wanted = sys.argv[1:]
got = [n.get("text") for n in tree.parse(path).iter() if n.get("class") == "android.widget.EditText"]
right = bool(got) and got[0].lower() == wanted
print("READ", name, "right" if right else "WRONG", got, "wanted", wanted)
PY
}
row() { for n in $(seq -w 1 20); do printf '%s%s' "$1" "$n"; done; }
keys='q:40:825 w:110:825 e:182:825 r:252:825 t:322:825 y:395:825 u:465:825 i:536:825 o:607:825 p:680:825'
for round in 1 2 3 4 5 6; do
  maestro test --test-output-dir "out/maestro-$round" walk-type/open.yaml || { shot "$round-not-open"; continue; }
  adb shell input text 'Write%s70%sby%s1'
  sleep 2
  shot "$round-0-prompt"
  adb shell input tap 644 618
  sleep 4
  shot "$round-1-writes"
  from=$(date +%s%3N)
  if [ $((round % 2)) = 1 ]; then
    wanted=$(row a)$(row b)$(row c)
    for part in a b c; do adb shell input text "$(row $part)"; done
  else
    taps='' wanted=''
    for turn in 1 2 3 4 5 6; do
      for key in $keys; do
        IFS=: read -r letter x y <<< "$key"
        taps="$taps input tap $x $y;" wanted="$wanted$letter"
      done
    done
    adb shell "$taps"
  fi
  echo "round $round: ${#wanted} characters in $(($(date +%s%3N) - from)) ms"
  shot "$round-2-typed"
  sleep 60
  shot "$round-3-done"
  field "$round" "$wanted"
done
