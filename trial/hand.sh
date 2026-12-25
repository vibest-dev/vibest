#!/usr/bin/env bash
# Offers a folder to another machine: bash trial/hand.sh <name> <folder>
# One line through the public relay carries about 12 KB a second, so the parts go side by side, and the pictures as JPEG.
set -euo pipefail
name=$1
folder=$2
work=/tmp/hand-$name
mkdir -p "$work"

if [ ! -x /tmp/dp/dumbpipe ]; then
  mkdir -p /tmp/dp
  curl -fsSL -o /tmp/dp/d.tgz https://github.com/n0-computer/dumbpipe/releases/download/v0.40.4/dumbpipe-v0.40.4-darwin-aarch64.tar.gz
  echo "5d445cc123d9d615ae12f0e2a8e98d256cbc0692ff43b44d7418df6abccb6a77  /tmp/dp/d.tgz" | shasum -a 256 -c -
  tar -xzf /tmp/dp/d.tgz -C /tmp/dp
fi

find "$folder" -name '*.png' | while read -r picture; do
  sips -Z 1400 -s format jpeg -s formatOptions 70 "$picture" --out "${picture%.png}.jpg" > /dev/null
done
tar -czf "$work/all.tgz" --exclude '*.png' -C "$folder" .
bytes=$(stat -f %z "$work/all.tgz")
part=$((bytes / 24 + 1))
[ "$part" -ge 300000 ] || part=300000
split -a 2 -b "$part" "$work/all.tgz" "$work/part."

for file in "$work"/part.??; do
  tmux new-session -d -s "hand-$name-${file##*.}" "/tmp/dp/dumbpipe listen < $file > /dev/null 2> $file.ticket; touch $file.fetched"
done
sleep 20

echo "$name $bytes bytes, sha256 $(shasum -a 256 "$work/all.tgz" | cut -c1-64)"
for file in "$work"/part.??; do
  echo "$name ${file##*.} $(grep -o 'endpoint[a-z0-9]*' "$file.ticket" | tail -1)"
done
