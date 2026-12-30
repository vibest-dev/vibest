#!/usr/bin/env bash
set -euo pipefail
REPO="${1:?usage: bookshop.sh <repo-dir> <bare-remote-dir>}"
REMOTE="${2:?usage: bookshop.sh <repo-dir> <bare-remote-dir>}"

rm -rf "$REPO" "$REMOTE"
mkdir -p "$REPO/docs"
git init --bare -q -b main "$REMOTE"
git init -q -b main "$REPO"
cd "$REPO"
git config user.name "Tessa"
git config user.email "tessa@elmbookshop.example"

cat > README.md << 'EOF'
# Elm Street Bookshop

Community reading-club materials and stock notes.
EOF

cat > docs/january-pack.md << 'EOF'
# January Reading-Club Pack

Draft placeholder.
EOF

cat > notes.txt << 'EOF'
Private shop notes
- Call supplier about paper bags
EOF

git add README.md docs/january-pack.md notes.txt
git commit -q -m "Initial bookshop setup"
git remote add origin "$REMOTE"
git push -q -u origin main

# Work on a feature branch so Commit & push / PR flows are realistic
git checkout -q -b january-pack

# Agent updates the January reading-club pack
cat > docs/january-pack.md << 'EOF'
# January Reading-Club Pack

Prepared for the Thursday evening reading club at 42 Elm Street.

## Meeting schedule (GFM table)

| Date | Book | Copies needed |
| --- | --- | ---: |
| 8 Jan | Winter Harbor | 12 |
| 15 Jan | Salt & Ink | 10 |
| 22 Jan | North Light | 9 |

## Stock check (HTML table)

<table>
  <thead>
    <tr><th>Title</th><th>In stock</th><th>Reorder</th></tr>
  </thead>
  <tbody>
    <tr><td>Winter Harbor</td><td>14</td><td>No</td></tr>
    <tr><td>Salt &amp; Ink</td><td>3</td><td>Yes (order 7)</td></tr>
    <tr><td>North Light</td><td>11</td><td>No</td></tr>
  </tbody>
</table>

<details>
  <summary>January tea and print budget</summary>
  <p><strong>Total budget:</strong> £48 across four evenings.<br/>Includes 40 printed flyers and loose-leaf tea.</p>
</details>

![Storefront banner](banner.png)

Event handout: [Open flyer](flyer.html)
EOF

cat > docs/flyer.html << 'EOF'
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>January Reading Club — Elm Street Bookshop</title>
  <style>
    body { font-family: Georgia, serif; background: #faf6ef; color: #1f1b16; max-width: 640px; margin: 32px auto; padding: 28px; border: 2px solid #8c5a2b; border-radius: 12px; }
    h1 { margin: 0 0 8px; color: #6b3e17; }
    .sub { color: #5c4b3b; margin-bottom: 18px; }
    table { width: 100%; border-collapse: collapse; margin: 16px 0; }
    th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #d9cbb8; }
    th { background: #f0e6d6; }
    .foot { margin-top: 18px; font-weight: bold; color: #4a2d12; }
  </style>
</head>
<body>
  <h1>January Reading Club</h1>
  <p class="sub">Thursdays at 18:30 · 42 Elm Street Bookshop · Free tea from 18:15</p>
  <table>
    <thead><tr><th>Date</th><th>Book</th><th>Host</th></tr></thead>
    <tbody>
      <tr><td>8 January</td><td>Winter Harbor</td><td>Tessa</td></tr>
      <tr><td>15 January</td><td>Salt &amp; Ink</td><td>Owen</td></tr>
      <tr><td>22 January</td><td>North Light</td><td>Priya</td></tr>
    </tbody>
  </table>
  <p class="foot">Bring a friend — copies £9.50 at the counter.</p>
</body>
</html>
EOF

# Tessa's private note edit (must stay uncommitted)
echo "- Private: replace front-door mat before Thursday" >> notes.txt
