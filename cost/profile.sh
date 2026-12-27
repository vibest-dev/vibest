#!/usr/bin/env bash
# What perf saw, as text.
cd cost-out
for data in /tmp/*.data; do
  sudo chown "$USER" "$data"
  name=$(basename "$data" .data)
  perf report -i "$data" --stdio --no-inline --no-children -g none --sort comm > "$name-threads.txt"
  perf report -i "$data" --stdio --no-inline --no-children -g none --sort comm,symbol --percent-limit 0.2 > "$name-self.txt"
  perf report -i "$data" --stdio --no-inline --children -g none --sort comm,symbol --percent-limit 0.5 > "$name-whole.txt"
  perf script -i "$data" --no-inline -F comm,tid,ip,sym | gzip > "$name-stacks.txt.gz"
done
