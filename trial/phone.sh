#!/usr/bin/env bash
set -uo pipefail
export PATH="$HOME/.local/bin:$PATH"
OUT=$PWD/walk-out HOST=mini.tail1.ts.net
bad=0
is() { if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "WRONG $1: expected <$2>, got <$3>"; bad=$((bad + 1)); fi; }
node=$(command -v node)
serve() { sudo env "PRETEND=$HOME/pretend" "$node" trial/https.mjs >> "$OUT/https.txt" 2>&1 & sleep 1; }
unserve() { sudo pkill -f trial/https.mjs; }

echo "== the phone trusts the certificate and knows the name"
adb root; sleep 3; adb wait-for-device
hash=$(openssl x509 -subject_hash_old -noout -in "$HOME/pretend/ca.pem")
adb push "$HOME/pretend/ca.pem" "/data/local/tmp/$hash.0"
cat > "$HOME/pretend/trust.sh" <<EOF
own=/data/misc/user/0/cacerts-added
mkdir -p \$own; cp /data/local/tmp/$hash.0 \$own/; chown -R system:system \$own; chmod 755 \$own; chmod 644 \$own/*; restorecon -R \$own
certs=/system/etc/security/cacerts
mkdir -p /data/local/tmp/certs
cp /apex/com.android.conscrypt/cacerts/* /data/local/tmp/certs/
mount -t tmpfs tmpfs \$certs
cp /data/local/tmp/certs/* /data/local/tmp/$hash.0 \$certs/
chown root:root \$certs/*; chmod 644 \$certs/*; chcon u:object_r:system_file:s0 \$certs/*
for each in 1 \$(pidof zygote64) \$(pidof zygote) \$(ps -A -o PID,PPID | grep " \$(pidof zygote64)\$" | awk '{print \$1}'); do
  nsenter --mount=/proc/\$each/ns/mnt -- /bin/mount --bind \$certs /apex/com.android.conscrypt/cacerts
done
ls /apex/com.android.conscrypt/cacerts | grep -c "$hash"
EOF
adb push "$HOME/pretend/trust.sh" /data/local/tmp/trust.sh
adb shell sh /data/local/tmp/trust.sh
adb shell ping -c 1 "$HOST" | head -1

serial=$(adb get-serialno)
flow() {
  local name=$1; shift
  maestro --device "$serial" test --test-output-dir "$OUT/maestro/$name" "$@" "trial/flows/$name.yaml" > "$OUT/$name.txt" 2>&1
  local code=$?
  mkdir -p "$OUT/pictures"; find "$OUT/maestro/$name" -name '*.png' -exec cp {} "$OUT/pictures/" \;
  [ $code = 0 ] || tail -30 "$OUT/$name.txt"
  is "$name" 0 $code
}
v() { (cd "$HOME/shop" && vibest "$@"); }
new() { v device add 2> /dev/null; }
as_part() { jq -rn --arg text "$1" '$text | @uri'; }
phones() { v device ls | jq '.data | length'; }

adb install -r app/vibest.apk
adb shell wm size 1080x2400; adb shell wm density 420
id=$(jq -r '.data[0].environmentId' "$OUT/sessions.json")
serve
flow start
flow camera
echo "== the phone's own camera opens the link in a browser, which leads to the app"
link=$(new); is "a link of the network" yes "$(case "$link" in https://$HOST/auth/enter?code=*) echo yes ;; *) echo "$link" ;; esac)"
flow page -e "LINK=$link"
v device ls | jq -c '.data[]'
flow used -e "LINK=$(as_part "$link")"
flow computer -e "ID=$id"
echo "== put away for half a minute and taken out again"
flow home; sleep 30
adb shell am start -n "$(adb shell cmd package resolve-activity --brief dev.vibest.mobile | tail -1)" > /dev/null
flow again
echo "== the computer is on, the address is not there"
unserve; flow away -e NAME=10-no-address -e "SAYS=.*or this phone was removed there.*"; serve; flow back -e NAME=11-network
echo "== the computer is there, Vibest is not"
v server stop > /dev/null 2>&1; flow away -e NAME=12-no-vibest -e "SAYS=Vibest is not running on.*"; v server start > /dev/null 2>&1; flow back -e NAME=13-vibest
echo "== removed on the computer"
v device remove "$(v device ls | jq -r '.data[0].deviceId')" > /dev/null; is "removed" 0 $?
flow removed
flow paste -e "LINK=$(new)"
is "one phone" 1 "$(phones)"
echo "== an agent begins to need the person"
session=$(jq -r '[.data[] | select(.harness == "claude")][0].sessionId // .data[0].sessionId' "$OUT/sessions.json")
(sleep 35; cd "$HOME/shop" && VIBEST_SESSION_ID="$session" vibest attention open "Which plant goes on the first page?" > "$OUT/attention.txt" 2>&1) &
adb shell am start -a android.intent.action.VIEW -d "vibest:///" dev.vibest.mobile > /dev/null
flow banner
cat "$OUT/attention.txt"
echo "== a new code of the same computer, then the phone forgets it"
flow repair -e "LINK=$(as_part "$(new)")"; sleep 2; is "one phone, not two" 1 "$(phones)"
flow forget -e "ID=$id"; sleep 2; is "signed out on the computer too" 0 "$(phones)"
echo "== the phone forgets a computer that does not answer"
flow repair -e "LINK=$(as_part "$(new)")"
unserve; flow forget-away -e "ID=$id"; serve
is "it still lists the phone, as the app said" 1 "$(phones)"
v device remove "$(v device ls | jq -r '.data[0].deviceId')"
echo "== a trial at 127.0.0.1"
port=$(jq -r .http.port "$HOME/.vibest/vibestd.json"); adb reverse "tcp:$port" "tcp:$port"
flow trial -e "LINK=$(as_part "$(jq -r --arg id "$id" '.http | "\(.url)/auth/enter?token=\($id).\(.token)"' "$HOME/.vibest/vibestd.json")")"
is "it is no phone of the list" 0 "$(phones)"
flow forget -e "ID=$id"
echo "$bad wrong"
[ $bad = 0 ]
