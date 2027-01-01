#!/usr/bin/env bash
set -euo pipefail
SHOP=${1:?"usage: seed.sh <shop>"}
rm -rf "$SHOP"
mkdir -p "$SHOP"
cd "$SHOP"
git init -q -b main
git config user.name "Eli"
git config user.email "eli@shop.example"
cat > README.md << 'TXT'
# Corner plant shop
Weekend counter hours live in hours.md.
TXT
cat > hours.md << 'TXT'
# Weekend hours

Saturday counter closes at 4.
Sunday counter closes at 2.
TXT
cat > notes.txt << 'TXT'
Order compost on Tuesday.
TXT
git add .
git commit -qm "Add weekend hours"
