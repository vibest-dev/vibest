set -uo pipefail
export OUT=$PWD/walk-out REPO=$PWD
mkdir -p "$OUT"
mkdir -p "$HOME/.local/bin" "$HOME/pretend"
install -m 755 trial/tailscale "$HOME/.local/bin/tailscale"
echo '{"state":"NeedsLogin","serve":{}}' > "$HOME/pretend/tailscale.json"
pnpm exec turbo run pack:npm --filter=@vibest/cli -- --target linux-x64 --no-wrapper --archives dist/github > "$OUT/build.txt" 2>&1 || { tail -60 "$OUT/build.txt"; exit 1; }
bash trial/world.sh packages/cli/dist/github/vibest-linux-x64.tar.gz > "$OUT/world.txt" 2>&1 || { tail -40 "$OUT/world.txt"; exit 1; }
export PATH="$HOME/.local/bin:$PATH"

HOST=mini.tail1.ts.net
echo "127.0.0.1 $HOST" | sudo tee -a /etc/hosts > /dev/null
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=$HOST" -addext "subjectAltName=DNS:$HOST" -keyout "$HOME/pretend/key.pem" -out "$HOME/pretend/cert.pem" 2> /dev/null
sudo env "PRETEND=$HOME/pretend" "$(command -v node)" trial/https.mjs > "$OUT/https.txt" 2>&1 &
sleep 1

bad=0
is() { if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "WRONG $1: expected <$2>, got <$3>"; bad=$((bad + 1)); fi; }
has() { if grep -q -- "$2" <<< "$3"; then echo "ok    $1"; else echo "WRONG $1: no <$2> in <$3>"; bad=$((bad + 1)); fi; }
far() { curl -sS --cacert "$HOME/pretend/cert.pem" -H "vibest-protocol: $PROTOCOL" "$@"; }
code() { far -o /dev/null -w '%{http_code}' "$@"; }
PROTOCOL=$(sed -n 's/^export const PROTOCOL = \([0-9]*\).*/\1/p' packages/schema/src/version.ts)
port() { jq -r .http.port "$HOME/.vibest/vibestd.json"; }
cd "$HOME/shop"

echo "== what is missing is said"
mv "$HOME/.local/bin/tailscale" "$HOME/pretend/away"
text=$(vibest device add 2>&1); is "without Tailscale it fails" 1 $?; echo "$text"
mv "$HOME/pretend/away" "$HOME/.local/bin/tailscale"
text=$(vibest device add 2>&1); is "not signed in to Tailscale it fails" 1 $?; echo "$text"
pretend() { jq "$1" "$HOME/pretend/tailscale.json" > "$HOME/pretend/new" && mv "$HOME/pretend/new" "$HOME/pretend/tailscale.json"; }
mapping() { jq -cS .serve "$HOME/pretend/tailscale.json"; }
OTHER='"9443":"http://127.0.0.1:3000"'
pretend '.state = "Running" | .serve["443"] = "http://127.0.0.1:3000"'
text=$(vibest device add 2>&1); is "a taken port fails" 1 $?; echo "$text"
pretend ".serve = {$OTHER}"

echo "== sign in"
link=$(vibest device add 2> "$OUT/add.err"); cat "$OUT/add.err"
has "the link" "^https://$HOST/auth/enter?code=[0-9a-f]\{32\}$" "$link"
script -qec "vibest device add" /dev/null > "$OUT/add-terminal.txt"; head -40 "$OUT/add-terminal.txt"
CODE=${link##*code=}
before=$(port)
is "Tailscale leads to vibestd" "http://127.0.0.1:$before" "$(jq -r '.serve["443"]' "$HOME/pretend/tailscale.json")"
sign() { far -X POST -H 'content-type: application/json' -d "{\"code\":\"$1\",\"name\":\"Walk curl\"}" "$2/api/experimental/device/sign-in" "${@:3}"; }
echo "-- the phone's camera opens the link in a browser, a messenger looks at it before"
UA='Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1'
for i in 1 2; do is "the link's page" 200 "$(curl -sS --cacert "$HOME/pretend/cert.pem" -A "$UA" -c "$HOME/pretend/jar" -D "$OUT/link-headers.txt" -o "$OUT/link.html" -w '%{http_code}' "$link")"; done
cat "$OUT/link-headers.txt" "$OUT/link.html"; echo
has "leads to the app" "vibest://connect?link=https%3A%2F%2F$HOST%2Fauth%2Fenter%3Fcode%3D$CODE" "$(cat "$OUT/link.html")"
is "and signs nobody in" "0 0" "$(vibest device ls | jq '.data | length') $(grep -c "$HOST" "$HOME/pretend/jar")"
is "the code is no good at 127.0.0.1" 401 "$(sign "$CODE" "http://127.0.0.1:$before" -o /dev/null -w '%{http_code}')"
answer=$(sign "$CODE" "https://$HOST")
TOKEN=$(jq -r .token <<< "$answer"); DEVICE=$(jq -r .deviceId <<< "$answer")
jq '.token = "(hidden)"' <<< "$answer"
is "the second use is refused" 410 "$(sign "$CODE" "https://$HOST" -o "$OUT/second.txt" -w '%{http_code}')"; cat "$OUT/second.txt"; echo
AUTH="authorization: Bearer $TOKEN"
SESSION=$(jq -r '[.data[] | select(.harness == "pi")][0].sessionId // .data[0].sessionId' "$OUT/sessions.json")

echo "== read and listen"
is "a session is read" "$SESSION" "$(far -H "$AUTH" "https://$HOST/api/session/$SESSION" | jq -r '.sessionId // .session.sessionId')"
far -N -H "$AUTH" "https://$HOST/api/event" > "$OUT/events.txt" & events=$!
VIBESTD=$(jq -r .http.token "$HOME/.vibest/vibestd.json")
is "the token of vibestd.json works at 127.0.0.1" 200 "$(code -H "authorization: Bearer $VIBESTD" "http://127.0.0.1:$before/api/session")"
is "and not from outside" 401 "$(code -H "authorization: Bearer $VIBESTD" "https://$HOST/api/session")"
is "nor with a Host of its own choice" 403 "$(code -H "authorization: Bearer $VIBESTD" -H "host: 127.0.0.1:$before" "https://$HOST/api/session")"
is "no token" 401 "$(code "https://$HOST/api/session")"
is "a foreign page" 403 "$(code -H "$AUTH" -H 'origin: https://evil.example' "https://$HOST/api/session")"
is "a foreign Host" 401 "$(code -H "$AUTH" -H 'host: evil.example' "http://127.0.0.1:$before/api/session")"

echo "== the phone's own code"
phone=$(vibest device add 2> /dev/null)
(cd "$REPO/packages/app-api" && NODE_EXTRA_CA_CERTS="$HOME/pretend/cert.pem" exec bun walk-phone.ts "$phone") > "$OUT/phone.txt" 2>&1 & app=$!
sleep 6
is "a message is sent from outside" 200 "$(far -o "$OUT/send.txt" -w '%{http_code}' -X POST -H "$AUTH" -H 'content-type: application/json' -d '{"text":"hello from the phone"}' "https://$HOST/api/session/$SESSION/send")"; head -c 400 "$OUT/send.txt"; echo
sleep 8
has "the stream tells of it" "session" "$(grep -o '"type":"[a-z.]*"' "$OUT/events.txt" | sort | uniq -c)"
vibest device ls | tee "$OUT/devices.json" | jq -c '.data[]'

echo "== vibest web stays on this computer"
page=$(vibest web --no-open 2> /dev/null | grep -o 'http://[^ ]*')
has "its link" "^http://127.0.0.1:$before/auth/enter?ticket=" "$page"
is "signs the browser here in" 303 "$(curl -sS -c "$HOME/pretend/jar" -o /dev/null -w '%{http_code}' "$page")"
COOKIE=$(awk '/vibest_web_/ {print $6 "=" $7}' "$HOME/pretend/jar")
is "its page" 200 "$(curl -sS -H "cookie: $COOKIE" -o /dev/null -w '%{http_code}' "http://127.0.0.1:$before/")"
is "not through Tailscale" 401 "$(code -H "cookie: $COOKIE" "https://$HOST/")"
is "nor its calls" 401 "$(code -H "cookie: $COOKIE" -H 'sec-fetch-site: same-origin' "https://$HOST/api/session")"
is "and it is no phone" 0 "$(vibest device ls | jq '[.data[] | select(.name | startswith("Walk") | not)] | length')"

echo "== only the person"
for call in "GET /api/experimental/device" "POST /api/experimental/device" "DELETE /api/experimental/device/$DEVICE"; do
  set -- $call
  is "an agent: $call" 403 "$(curl -sS --unix-socket "$HOME/.vibest/vibest.sock" -X "$1" -H "vibest-protocol: $PROTOCOL" -H "vibest-session-id: $SESSION" -H 'content-type: application/json' $([ "$1" = POST ] && echo '-d {}') -o "$OUT/agent.txt" -w '%{http_code}' "http://x$2")"
done
cat "$OUT/agent.txt"; echo

echo "== vibestd starts again"
run=$(jq -r .pid "$HOME/.vibest/vibestd.json")
vibest server restart --yes > "$OUT/restart.txt" 2>&1; is "restarted" 0 $?; tail -3 "$OUT/restart.txt"
if [ "$run" != "$(jq -r .pid "$HOME/.vibest/vibestd.json")" ]; then echo "ok    another process"; else is "another process" other "$run"; fi
sleep 3; is "Tailscale leads to where it is now" "{\"443\":\"http://127.0.0.1:$(port)\",$OTHER}" "$(mapping)"
is "still signed in" 200 "$(code -H "$AUTH" "https://$HOST/api/session")"
is "the web page is not, as ever" 401 "$(curl -sS -H "cookie: $COOKIE" -o /dev/null -w '%{http_code}' "http://127.0.0.1:$(port)/")"
kill $events 2> /dev/null; far -N -H "$AUTH" "https://$HOST/api/event" > "$OUT/events-2.txt" & events=$!
sleep 8
for i in $(seq 20); do
  far -H "$AUTH" "https://$HOST/api/session" > "$OUT/sessions-after.json"
  [ "$(jq '.data | length' "$OUT/sessions-after.json")" = 4 ] && break
  sleep 3
done
echo "agents running after $i looks: $(jq '.data | length' "$OUT/sessions-after.json")"; tail -5 "$OUT/restart.txt"
sleep 3
has "the phone app is connected again" "event server.connected" "$(sed 1,20d "$OUT/phone.txt")"
is "with the same sessions as the computer" "$(jq '.data | length' "$OUT/sessions-after.json")" "$(grep -oE '(connected|vibest…), [0-9]+ sessions' "$OUT/phone.txt" | tail -1 | grep -oE '[0-9]+')"

echo "== the address lives as long as it is of use"
vibest server stop > /dev/null 2>&1
for i in $(seq 10); do [ "$(mapping)" = "{$OTHER}" ] && break; sleep 1; done; echo "after $i looks"
is "Vibest stops: it is gone, and the other one stays" "{$OTHER}" "$(mapping)"
pretend '.state = "NoState"'
vibest server start > /dev/null 2>&1; sleep 3
is "Tailscale is not there yet" "{$OTHER}" "$(mapping)"
pretend '.state = "Running"'; sleep 12
is "and comes later" "{\"443\":\"http://127.0.0.1:$(port)\",$OTHER}" "$(mapping)"
kill -9 "$(jq -r .pid "$HOME/.vibest/vibestd.json")"; sleep 1
echo "after a crash: $(mapping)"
vibest server start > /dev/null 2>&1; sleep 4
is "the next start sets it right" "{\"443\":\"http://127.0.0.1:$(port)\",$OTHER}" "$(mapping)"
is "still signed in" 200 "$(code -H "$AUTH" "https://$HOST/api/session")"
moved=$(vibest device add --https-port 8443 2> /dev/null)
has "another port" "^https://$HOST:8443/auth/enter" "$moved"
is "takes the old one down" "{\"8443\":\"http://127.0.0.1:$(port)\",$OTHER}" "$(mapping)"
is "a phone that knew the old one signs in again, or asks there" 200 "$(code -H "$AUTH" "https://$HOST:8443/api/session")"
back=$(vibest device add --https-port 443 2> /dev/null)
is "and back" "{\"443\":\"http://127.0.0.1:$(port)\",$OTHER}" "$(mapping)"
kill $events 2> /dev/null; far -N -H "$AUTH" "https://$HOST/api/event" > "$OUT/events-3.txt" & events=$!
sleep 8

echo "== removed"
vibest device remove "$DEVICE"; is "removed" 0 $?
sleep 1
if kill -0 $events 2> /dev/null; then is "its stream ended" ended open; else is "its stream ended" ended ended; fi
is "its token is refused" 401 "$(code -H "$AUTH" "https://$HOST/api/session")"
is "the phone app goes on" "" "$(grep 'signed out' "$OUT/phone.txt")"
vibest device remove "$(vibest device ls | jq -r '.data[] | select(.name == "Walk phone") | .deviceId')"
sleep 6
has "and is told when it is its turn" "signed out" "$(cat "$OUT/phone.txt")"
kill $app 2> /dev/null
cat "$OUT/phone.txt"
echo "two codes were not used and hold the address for five minutes: $(mapping)"
sleep 305
is "nobody is signed in: it is gone, and the other one stays" "{$OTHER}" "$(mapping)"
vibest server stop > /dev/null 2>&1; sleep 3
vibest device add > /dev/null 2>&1; is "a phone is added while Vibest is stopped, which starts it" 0 $?
sleep 5; is "and its address stays" "{\"443\":\"http://127.0.0.1:$(port)\",$OTHER}" "$(mapping)"

echo "== nothing secret is kept"
python3 - "$HOME/.vibest/vibest.db" <<'EOF'
import sqlite3, sys
db = sqlite3.connect(sys.argv[1])
for row in db.execute("SELECT id, name, length(token_hash), created_at, used_at FROM device"): print(row)
print(dict(db.execute("SELECT key, value FROM kv WHERE key IN ('tailscale_https_port', 'tailscale_target')").fetchall()))
EOF
for secret in "$CODE" "$TOKEN" "$VIBESTD" "${phone##*code=}" "${back##*code=}"; do
  is "in no log and not in the database" "" "$(grep -rlaF --include='*.log*' --include='vibest.db*' -e "$secret" "$HOME/.vibest")"
done
has "the search does look there" "vibest.db" "$(grep -rlaF --include='*.log*' --include='vibest.db*' -e "tailscale_https_port" "$HOME/.vibest")"
grep -h -i -E 'tailscale|phones cannot' "$HOME"/.vibest/*.log "$HOME"/.vibest/**/*.log 2> /dev/null | tail -5
cat "$HOME/pretend/calls"
echo "$bad wrong"
[ $bad = 0 ]
