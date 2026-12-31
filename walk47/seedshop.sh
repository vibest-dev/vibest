#!/usr/bin/env bash
set -euo pipefail
SHOP=${1:?"usage: seedshop.sh <shop_dir> <remote_dir>"}
REMOTE=${2:?"usage: seedshop.sh <shop_dir> <remote_dir>"}

rm -rf "$SHOP" "$REMOTE"
git init --bare -q -b main "$REMOTE"
mkdir -p "$SHOP"
cd "$SHOP"
git init -q -b main
git config user.name "Nadia"
git config user.email "nadia@meadowbrook.example"

cat > README.md << 'EOF'
# Meadowbrook Seed Shop

Neighborhood nursery and heirloom seed orders.
EOF

cat > catalog.md << 'EOF'
# Seed Catalog

## Winter stock
- Broad bean — £2.80 (in stock)
- Winter garlic — £3.50 (in stock)
EOF

cat > prices.json << 'EOF'
{
  "currency": "GBP",
  "freeDeliveryOver": 25,
  "items": {
    "broad-bean": 2.8,
    "winter-garlic": 3.5
  }
}
EOF

cat > delivery.md << 'EOF'
# Delivery zones

- Zone A (under 3 miles): £3.00
EOF

cat > check.sh << 'EOF'
#!/bin/sh
set -e
node -e 'JSON.parse(require("fs").readFileSync("prices.json", "utf8"))'
grep -q "Seed Catalog" catalog.md
echo "catalog-check: PASS ($(wc -l < catalog.md | tr -d ' ') lines)"
EOF
chmod +x check.sh

cat > server.mjs << 'EOF'
import http from "node:http";
import fs from "node:fs";
const port = Number(process.env.PORT || 4173);
const server = http.createServer((req, res) => {
  const md = fs.readFileSync("catalog.md", "utf8");
  res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
  res.end("Meadowbrook Preview Server\n" + md);
});
server.listen(port, "127.0.0.1", () => {
  console.log(`SEED_PREVIEW_READY http://127.0.0.1:${port}`);
});
EOF

cat > notes.txt << 'EOF'
Private nursery notes
- Order compost bags Tuesday
EOF

git add .
git commit -qm "Initial nursery catalog"
git remote add origin "$REMOTE"
git push -q -u origin main

# Create spring-catalog feature branch with 2 commits + staged + unstaged edits
git checkout -q -b spring-catalog

cat >> catalog.md << 'EOF'

## Spring heirloom seeds
- Sungold tomato — £3.20 (pre-order)
- Sweet basil — £2.40 (in stock)
- Sugar snap pea — £2.90 (in stock)
EOF

cat > prices.json << 'EOF'
{
  "currency": "GBP",
  "freeDeliveryOver": 25,
  "items": {
    "broad-bean": 2.8,
    "winter-garlic": 3.5,
    "sungold-tomato": 3.2,
    "sweet-basil": 2.4,
    "sugar-snap-pea": 2.9
  }
}
EOF
git add catalog.md prices.json
git commit -qm "Add spring seed list"

cat >> delivery.md << 'EOF'
- Zone B (3 to 6 miles): £4.50
- Saturday morning nursery pickup: 08:30–12:00 (free)
EOF

cat >> README.md << 'EOF'

Spring catalog preview lives on branch `spring-catalog`.
EOF
git add delivery.md README.md
git commit -qm "Update delivery zones"

# Staged changes (2 files: catalog.md, check.sh)
echo "- Purple sprouting broccoli — £3.10 (new)" >> catalog.md
cat > check.sh << 'EOF'
#!/bin/sh
set -e
count=$(node -e 'const p = JSON.parse(require("fs").readFileSync("prices.json", "utf8")); const n = Object.keys(p.items).length; if (n < 5) process.exit(1); console.log(n);')
grep -q "Spring heirloom seeds" catalog.md
echo "catalog-check: PASS ($count items)"
EOF
chmod +x check.sh
git add catalog.md check.sh

# Unstaged changes (3 files: prices.json, server.mjs, notes.txt)
cat > prices.json << 'EOF'
{
  "currency": "GBP",
  "freeDeliveryOver": 25,
  "items": {
    "broad-bean": 2.8,
    "winter-garlic": 3.5,
    "sungold-tomato": 3.4,
    "sweet-basil": 2.4,
    "sugar-snap-pea": 2.9,
    "purple-broccoli": 3.1
  }
}
EOF

cat > server.mjs << 'EOF'
import http from "node:http";
import fs from "node:fs";
const port = Number(process.env.PORT || 4173);
const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok");
    return;
  }
  const md = fs.readFileSync("catalog.md", "utf8");
  res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
  res.end("Meadowbrook Preview Server\n" + md);
});
server.listen(port, "127.0.0.1", () => {
  console.log(`SEED_PREVIEW_READY http://127.0.0.1:${port}`);
});
EOF

echo "- Private: fix greenhouse latch before frost" >> notes.txt
