set -uo pipefail
export OUT=$PWD/walk-out REPO=$PWD
mkdir -p "$OUT" "$HOME/.local/bin" "$HOME/pretend"
pnpm exec turbo run pack:npm --filter=@vibest/cli -- --target linux-x64 --no-wrapper --archives dist/github > "$OUT/build.txt" 2>&1 || { tail -60 "$OUT/build.txt"; exit 1; }
install -m 755 trial/tailscale "$HOME/.local/bin/tailscale"
echo '{"state":"Running","serve":{}}' > "$HOME/pretend/tailscale.json"
bash trial/world.sh packages/cli/dist/github/vibest-linux-x64.tar.gz > "$OUT/world.txt" 2>&1 || { tail -40 "$OUT/world.txt"; exit 1; }
HOST=mini.tail1.ts.net
# The emulator asks this machine for names, and reaches its 127.0.0.1 as 10.0.2.2.
echo "10.0.2.2 $HOST" | sudo tee -a /etc/hosts > /dev/null
cd "$HOME/pretend"
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj "/CN=Walk CA" -addext "basicConstraints=critical,CA:TRUE" -keyout ca.key -out ca.pem 2> /dev/null
openssl req -newkey rsa:2048 -nodes -subj "/CN=$HOST" -keyout key.pem -out host.csr 2> /dev/null
printf 'subjectAltName=DNS:%s\nextendedKeyUsage=serverAuth\n' "$HOST" > host.ext
openssl x509 -req -days 2 -in host.csr -CA ca.pem -CAkey ca.key -CAcreateserial -extfile host.ext -out cert.pem 2> /dev/null
