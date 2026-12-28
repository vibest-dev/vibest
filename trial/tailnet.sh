#!/usr/bin/env bash
# One Tailscale network with two members on a runner, run by Headscale, so without an account of anybody: this machine,
# where the emulator stands, and the network namespace "pc", where vibestd runs. The emulator may send UDP to Tailscale
# addresses only, so a direct line past Tailscale cannot come about. Only for a machine that is thrown away.
set -euo pipefail
[ "${CI:-}" = true ] || { echo "Only on a machine that is thrown away (CI=true)." >&2; exit 1; }
dir=$RUNNER_TEMP/tailnet
mkdir -p "$dir" "$RUNNER_TEMP/bin"
curl -fsSL -o "$dir/headscale" https://github.com/juanfont/headscale/releases/download/v0.29.9/headscale_0.29.9_linux_amd64
chmod +x "$dir/headscale"
curl -fsSL https://tailscale.com/install.sh | sh > "$dir/install.txt" 2>&1

sudo ip netns add pc
sudo ip link add pc0 type veth peer name eth0 netns pc
sudo ip addr add 10.200.0.1/24 dev pc0
sudo ip link set pc0 up
sudo ip netns exec pc ip addr add 10.200.0.2/24 dev eth0
sudo ip netns exec pc ip link set lo up
sudo ip netns exec pc ip link set eth0 up
sudo ip netns exec pc ip route add default via 10.200.0.1
sudo mkdir -p /etc/netns/pc
echo "nameserver 1.1.1.1" | sudo tee /etc/netns/pc/resolv.conf > /dev/null
sudo sysctl -qw net.ipv4.ip_forward=1
out=$(ip route show default | awk '{print $5; exit}')
sudo iptables -t nat -A POSTROUTING -s 10.200.0.0/24 -o "$out" -j MASQUERADE
sudo iptables -I FORWARD 1 -o pc0 -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
sudo iptables -I FORWARD 1 -i pc0 -j ACCEPT

cat > "$dir/config.yaml" <<EOF
server_url: http://10.200.0.1:8080
listen_addr: 0.0.0.0:8080
metrics_listen_addr: 127.0.0.1:9091
grpc_listen_addr: 127.0.0.1:50443
grpc_allow_insecure: false
noise:
  private_key_path: $dir/noise.key
prefixes:
  v4: 100.64.0.0/10
  v6: fd7a:115c:a1e0::/48
  allocation: sequential
derp:
  server:
    enabled: false
  urls:
    - https://controlplane.tailscale.com/derpmap/default
  auto_update_enabled: false
database:
  type: sqlite
  sqlite:
    path: $dir/db.sqlite
unix_socket: $dir/headscale.sock
unix_socket_permission: "0770"
dns:
  magic_dns: false
  base_domain: tail.example
  override_local_dns: false
  nameservers:
    global: []
log:
  level: warn
EOF
nohup "$dir/headscale" -c "$dir/config.yaml" serve > "$dir/headscale.txt" 2>&1 &
for _ in $(seq 30); do curl -fsS http://10.200.0.1:8080/health > /dev/null 2>&1 && break; sleep 1; done
curl -fsS http://10.200.0.1:8080/health || { tail -20 "$dir/headscale.txt"; exit 1; }
"$dir/headscale" -c "$dir/config.yaml" users create trial > /dev/null
key=$("$dir/headscale" -c "$dir/config.yaml" preauthkeys create --user 1 --reusable --expiration 3h | tail -1)
echo "::add-mask::$key"

sudo systemctl start tailscaled
sudo tailscale up --login-server=http://10.200.0.1:8080 --auth-key="$key" --accept-dns=false --hostname=phone --timeout=60s
sudo ip netns exec pc sh -c "nohup tailscaled --state=$dir/pc.state --socket=$dir/pc.sock --port=41642 > $dir/pc.txt 2>&1 &"
sleep 3
sudo tailscale --socket="$dir/pc.sock" up --login-server=http://10.200.0.1:8080 --auth-key="$key" --accept-dns=false --hostname=computer --timeout=60s
pc=$(sudo tailscale --socket="$dir/pc.sock" ip -4)
for _ in $(seq 20); do tailscale ping --c 3 "$pc" && break; sleep 2; done
tailscale ping --c 1 "$pc"

me=$(id -u)
for table in iptables ip6tables; do sudo "$table" -A OUTPUT -m owner --uid-owner "$me" -p udp --dport 53 -j ACCEPT; done
sudo iptables -A OUTPUT -m owner --uid-owner "$me" -d 127.0.0.0/8 -j ACCEPT
sudo iptables -A OUTPUT -m owner --uid-owner "$me" -p udp -d 100.64.0.0/10 -j ACCEPT
for table in iptables ip6tables; do sudo "$table" -A OUTPUT -m owner --uid-owner "$me" -p udp -j REJECT; done

cat > "$RUNNER_TEMP/bin/vibest" <<EOF
#!/bin/sh
exec sudo ip netns exec pc sudo -u $(id -un) env HOME=$HOME PATH=$HOME/.local/bin:/usr/bin:/bin TERM=xterm-256color $HOME/.local/bin/vibest "\$@"
EOF
chmod +x "$RUNNER_TEMP/bin/vibest"
