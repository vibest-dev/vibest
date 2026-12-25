set -uo pipefail
export OUT=$PWD/walk-out REPO=$PWD
mkdir -p "$OUT" "$HOME/.local/bin" "$HOME/tail"
pnpm exec turbo run pack:npm --filter=@vibest/cli -- --target linux-x64 --no-wrapper --archives dist/github > "$OUT/build.txt" 2>&1 || { tail -60 "$OUT/build.txt"; exit 1; }
bash trial/world.sh packages/cli/dist/github/vibest-linux-x64.tar.gz > "$OUT/world.txt" 2>&1 || { tail -40 "$OUT/world.txt"; exit 1; }
export PATH="$HOME/.local/bin:$PATH"

bad=0
is() { if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "WRONG $1: expected <$2>, got <$3>"; bad=$((bad + 1)); fi; }
has() { if grep -q -- "$2" <<< "$3"; then echo "ok    $1"; else echo "WRONG $1: no <$2> in <$3>"; bad=$((bad + 1)); fi; }

HOST=mini.tail1.ts.net CONTROL=control.walk.test
tail=$HOME/tail
ca=$tail/ca.pem
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=Walk CA" -keyout "$tail/ca.key" -out "$ca" 2> /dev/null
certificate() {
  openssl req -newkey rsa:2048 -nodes -subj "/CN=$1" -keyout "$tail/$1.key" -out "$tail/$1.csr" 2> /dev/null
  printf 'subjectAltName=DNS:%s\n' "$1" > "$tail/$1.ext"
  openssl x509 -req -days 2 -in "$tail/$1.csr" -CA "$ca" -CAkey "$tail/ca.key" -CAcreateserial -extfile "$tail/$1.ext" -out "$tail/$1.crt" 2> /dev/null
}
certificate "$HOST"; certificate "$CONTROL"
sudo cp "$ca" /usr/local/share/ca-certificates/walk.crt && sudo update-ca-certificates > /dev/null 2>&1
echo "127.0.0.1 $CONTROL" | sudo tee -a /etc/hosts > /dev/null

echo "== the real program, a control server of our own, no account"
V=1.106.6
curl -fsSL -o "$tail/tailscale.tgz" "https://pkgs.tailscale.com/stable/tailscale_${V}_amd64.tgz"
echo "$(curl -fsSL "https://pkgs.tailscale.com/stable/tailscale_${V}_amd64.tgz.sha256")  $tail/tailscale.tgz" | sha256sum -c -
tar xzf "$tail/tailscale.tgz" -C "$tail"
sudo install "$tail/tailscale_${V}_amd64/tailscale" "$tail/tailscale_${V}_amd64/tailscaled" /usr/local/bin/
git clone -q --depth 1 --branch v0.29.9 https://github.com/juanfont/headscale "$tail/headscale"
perl -0pi -e 's/(\n\treturn dnsConfig\n\}\n\n\/\/ nextDNSProfileFromCapMap)/\n\tdnsConfig.CertDomains = []string{"mini.tail1.ts.net"}\n$1/' "$tail/headscale/hscontrol/mapper/mapper.go"
is "headscale names the certificate" 1 "$(grep -c CertDomains "$tail/headscale/hscontrol/mapper/mapper.go")"
(cd "$tail/headscale" && GOTOOLCHAIN=auto GOFLAGS=-mod=mod go build -o "$tail/hs" ./cmd/headscale) > "$OUT/headscale-build.txt" 2>&1 || { tail -30 "$OUT/headscale-build.txt"; exit 1; }
mkdir -p "$tail/state"
cat > "$tail/config.yaml" <<EOF
server_url: https://$CONTROL:8443
listen_addr: 127.0.0.1:8443
metrics_listen_addr: 127.0.0.1:9090
grpc_listen_addr: 127.0.0.1:50443
noise: { private_key_path: $tail/state/noise.key }
prefixes: { v4: 100.64.0.0/10, v6: "fd7a:115c:a1e0::/48", allocation: sequential }
derp:
  server: { enabled: true, region_id: 999, region_code: walk, region_name: Walk, verify_clients: false, stun_listen_addr: "127.0.0.1:3478", private_key_path: $tail/state/derp.key, automatically_add_embedded_derp_region: true, ipv4: 127.0.0.1 }
  urls: []
  paths: []
  auto_update_enabled: false
disable_check_updates: true
database: { type: sqlite, sqlite: { path: $tail/state/db.sqlite } }
tls_cert_path: $tail/$CONTROL.crt
tls_key_path: $tail/$CONTROL.key
log: { level: info, format: text }
policy: { mode: file, path: $tail/policy.json }
dns: { magic_dns: true, base_domain: tail1.ts.net, override_local_dns: false, nameservers: { global: [], split: {} }, search_domains: [], extra_records: [] }
unix_socket: $tail/hs.sock
unix_socket_permission: "0770"
EOF
echo '{ "acls": [{ "action": "accept", "src": ["*"], "dst": ["*:*"] }] }' > "$tail/policy.json"
hs() { "$tail/hs" -c "$tail/config.yaml" "$@"; }
"$tail/hs" -c "$tail/config.yaml" serve > "$OUT/headscale.txt" 2>&1 & headscale=$!
for i in $(seq 20); do curl -fsS "https://$CONTROL:8443/health" > /dev/null 2>&1 && break; sleep 1; done
hs users create walk > /dev/null; KEY=$(hs preauthkeys create --user 1 --reusable --expiration 1h 2> /dev/null | tail -1)
is "a key of our own control server" yes "$([ ${#KEY} -gt 20 ] && echo yes || tail -5 "$OUT/headscale.txt")"

cd "$HOME/shop"
echo "== what is missing is said, by the real program"
add() { text=$(timeout 60 vibest device add "$@" 2>&1); local code=$?; echo "$text"; return $code; }
add; has "tailscaled does not run" "did not answer as expected\|not connected" "$text"
sudo mkdir -p /var/lib/tailscale/certs /var/run/tailscale
sudo cp "$tail/$HOST.crt" "$tail/$HOST.key" /var/lib/tailscale/certs/
sudo /usr/local/bin/tailscaled --state=/var/lib/tailscale/tailscaled.state --statedir=/var/lib/tailscale --socket=/var/run/tailscale/tailscaled.sock --port=41641 --no-logs-no-support > "$OUT/tailscaled.txt" 2>&1 &
sleep 3
add; has "not signed in" "not connected on this computer" "$text"
sudo tailscale up --login-server "https://$CONTROL:8443" --auth-key "$KEY" --hostname mini --accept-dns=false --timeout 40s; is "the computer is in the network" 0 $?
tailscale status --json --peers=false | jq -c '{BackendState, DNSName: .Self.DNSName, https: (.Self.CapMap // {} | has("https")), CertDomains}'
add; has "certificates are off" "HTTPS certificates are off" "$text"
echo '{ "acls": [{ "action": "accept", "src": ["*"], "dst": ["*:*"] }], "nodeAttrs": [{ "target": ["*"], "attr": ["https"] }] }' > "$tail/policy.json"
kill -HUP $headscale; sleep 4
tailscale status --json --peers=false | jq -c '{https: (.Self.CapMap // {} | has("https")), CertDomains}'
add; has "this user may not serve" "does not let this user" "$text"
sudo tailscale set --operator="$USER"
tailscale serve --bg --https=443 http://127.0.0.1:3000 > /dev/null 2>&1
tailscale serve status --json
add; has "a taken port" "already serves something else on port 443" "$text"
tailscale serve --https=443 off
tailscale serve --bg --https=9443 http://127.0.0.1:3000 > /dev/null 2>&1
served() { tailscale serve status --json | jq -cS '(.Web // {}) | with_entries({key: (.key | split(":")[1]), value: .value.Handlers["/"].Proxy})'; }
OTHER='"9443":"http://127.0.0.1:3000"'
here() { echo "{\"443\":\"http://127.0.0.1:$(port)\",$OTHER}"; }

echo "== a second device in the network"
mkdir -p "$tail/phone"
/usr/local/bin/tailscaled --tun=userspace-networking --state="$tail/phone/state" --statedir="$tail/phone" --socket="$tail/phone.sock" --port=41642 --socks5-server=127.0.0.1:1055 --outbound-http-proxy-listen=127.0.0.1:1056 --no-logs-no-support > "$OUT/phone-tailscaled.txt" 2>&1 &
sleep 3
tailscale --socket="$tail/phone.sock" up --login-server "https://$CONTROL:8443" --auth-key "$KEY" --hostname phone --accept-dns=false --timeout 40s; is "the phone is in the network" 0 $?
tailscale --socket="$tail/phone.sock" ping -c 5 mini | tail -2

PROTOCOL=$(sed -n 's/^export const PROTOCOL = \([0-9]*\).*/\1/p' "$REPO/packages/schema/src/version.ts")
far() { curl -sS -m 40 --proxy socks5h://127.0.0.1:1055 --cacert "$ca" -H "vibest-protocol: $PROTOCOL" "$@"; }
code() { far -o /dev/null -w '%{http_code}' "$@"; }
port() { jq -r .http.port "$HOME/.vibest/vibestd.json"; }
echo "== sign in"
link=$(vibest device add 2> "$OUT/add.err"); cat "$OUT/add.err"
has "the link" "^https://$HOST/auth/enter?code=[0-9a-f]\{32\}$" "$link"
tailscale serve status --json
before=$(port); CODE=${link##*code=}
sign() { far -X POST -H 'content-type: application/json' -d "{\"code\":\"$CODE\",\"name\":\"Walk curl\"}" "https://$HOST/api/experimental/device/sign-in" "$@"; }
is "a browser there gets the page that leads to the app" 200 "$(far -c "$tail/jar" -o "$OUT/link.html" -w '%{http_code}' "$link")"
has "its button" "vibest://connect?link=" "$(cat "$OUT/link.html")"
is "and no cookie" 0 "$(grep -c "$HOST" "$tail/jar")"
is "nor the web page" 401 "$(code "https://$HOST/")"
answer=$(sign); jq '.token = "(hidden)"' <<< "$answer"
TOKEN=$(jq -r .token <<< "$answer"); DEVICE=$(jq -r .deviceId <<< "$answer"); AUTH="authorization: Bearer $TOKEN"
is "the second use is refused" 410 "$(sign -o /dev/null -w '%{http_code}')"
SESSION=$(jq -r '.data[0].sessionId' "$OUT/sessions.json")
is "a session is read" 200 "$(code -H "$AUTH" "https://$HOST/api/session/$SESSION")"
is "no token" 401 "$(code "https://$HOST/api/session")"
is "the token of vibestd.json is no good from outside" 401 "$(code -H "authorization: Bearer $(jq -r .http.token "$HOME/.vibest/vibestd.json")" "https://$HOST/api/session")"

echo "== the phone's own code, all the way"
phone=$(vibest device add 2> /dev/null)
(cd "$REPO/packages/app-api" && NODE_EXTRA_CA_CERTS="$ca" HTTPS_PROXY=http://127.0.0.1:1056 https_proxy=http://127.0.0.1:1056 exec bun walk-phone.ts "$phone") > "$OUT/phone.txt" 2>&1 & app=$!
sleep 6
is "a message is sent from outside" 200 "$(code -X POST -H "$AUTH" -H 'content-type: application/json' -d '{"text":"hello from the phone"}' "https://$HOST/api/session/$SESSION/send")"
sleep 6
echo "== the address lives as long as it is of use"
is "it leads here, next to the other one" "$(here)" "$(served)"
vibest server restart --yes > /dev/null 2>&1; sleep 4
is "after a restart too" "$(here)" "$(served)"
is "still signed in" 200 "$(code -H "$AUTH" "https://$HOST/api/session")"
vibest server stop > /dev/null 2>&1
for i in $(seq 10); do [ "$(served)" = "{$OTHER}" ] && break; sleep 1; done; echo "after $i looks"
is "Vibest stops: it is gone, and the other one stays" "{$OTHER}" "$(served)"
far -o /dev/null "https://$HOST/api/session"; is "nothing answers there" 97 $?
sleep 5
sudo tailscale down; vibest server start > /dev/null 2>&1; sleep 4
sudo tailscale up --login-server "https://$CONTROL:8443" --hostname mini --accept-dns=false --operator="$USER" --timeout 40s; echo "tailscale up: $?"
for i in $(seq 40); do [ "$(served)" = "$(here)" ] && break; sleep 2; done
is "Tailscale came after Vibest: the address is there after $i looks" "$(here)" "$(served)"
is "and lets the phone in" 200 "$(code -H "$AUTH" "https://$HOST/api/session")"
kill -9 "$(jq -r .pid "$HOME/.vibest/vibestd.json")"; sleep 1
echo "after a crash: $(served), $(code "https://$HOST/api/session")"
vibest server start > /dev/null 2>&1; sleep 5
is "the next start sets it right" "$(here)" "$(served)"
moved=$(vibest device add --https-port 8443 2> /dev/null)
is "another port takes the old one down" "{\"8443\":\"http://127.0.0.1:$(port)\",$OTHER}" "$(served)"
is "and the token goes on there" 200 "$(code -H "$AUTH" "https://$HOST:8443/api/session")"
vibest device add --https-port 443 > /dev/null 2>&1; sleep 8

echo "== removed"
vibest device remove "$DEVICE"; is "its token is refused" 401 "$(code -H "$AUTH" "https://$HOST/api/session")"
vibest device remove "$(vibest device ls | jq -r '.data[] | select(.name == "Walk phone") | .deviceId')"
sleep 8
has "the phone app hears it" "signed out" "$(cat "$OUT/phone.txt")"
sleep 305
is "nobody is signed in: it is gone, and the other one stays" "{$OTHER}" "$(served)"
sudo tailscale down; sleep 2
add; has "not connected any more" "not connected on this computer" "$text"
kill $app 2> /dev/null; cat "$OUT/phone.txt"
grep -h -i tailscale "$HOME"/.vibest/*.log "$HOME"/.vibest/**/*.log 2> /dev/null | tail -20
echo "$bad wrong"
[ $bad = 0 ]
