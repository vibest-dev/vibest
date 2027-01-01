#!/usr/bin/env python3
import json
import sys


def load(path):
    rows = []
    for line in open(path, encoding="utf-8", errors="replace"):
        line = line.strip()
        if not line.startswith("{"):
            continue
        try:
            rows.append(json.loads(line))
        except json.JSONDecodeError:
            pass
    return rows


def num(value):
    if value is None or value in ("", "-"):
        return None
    return float(value)


def pick(rows, name, ymin, ymax, xmin, xmax, how):
    hits = []
    for row in rows:
        label = row.get("name") or ""
        if how == "in":
            if name not in label:
                continue
        elif label != name and not label.startswith(name + " ") and not label.startswith(name + ","):
            continue
        if ymin is not None and row["y"] < ymin:
            continue
        if ymax is not None and row["y"] > ymax:
            continue
        if xmin is not None and row["x"] < xmin:
            continue
        if xmax is not None and row["x"] > xmax:
            continue
        if row["w"] < 4 or row["h"] < 4:
            continue
        hits.append(row)
    return hits


def best(hits, role):
    if role == "wide":
        hits.sort(key=lambda row: -(row["w"] * row["h"]))
        return hits[0]
    if role:
        preferred = [row for row in hits if role.lower() in (row.get("role") or "").lower()]
        if preferred:
            hits = preferred
    hits.sort(key=lambda row: (row["w"] * row["h"], row["y"]))
    return hits[0]


def main():
    rows = load(sys.argv[1])
    cmd = sys.argv[2]
    if cmd == "click":
        name = sys.argv[3]
        ymin, ymax, xmin, xmax = map(num, sys.argv[4:8])
        role = sys.argv[8] if len(sys.argv) > 8 and sys.argv[8] != "-" else None
        how = sys.argv[9] if len(sys.argv) > 9 else "eq"
        hits = pick(rows, name, ymin, ymax, xmin, xmax, how)
        if not hits:
            sys.exit(1)
        row = best(hits, role)
        print(int(row["x"] + row["w"] / 2), int(row["y"] + row["h"] / 2))
    elif cmd == "box":
        name = sys.argv[3]
        ymin, ymax, xmin, xmax = map(num, sys.argv[4:8])
        how = sys.argv[8] if len(sys.argv) > 8 else "eq"
        hits = pick(rows, name, ymin, ymax, xmin, xmax, how)
        if not hits:
            sys.exit(1)
        row = best(hits, None)
        print(f"{row['x']:.1f} {row['y']:.1f} {row['w']:.1f} {row['h']:.1f} {row.get('role', '')} {row['name']}")
    elif cmd == "inside":
        name = sys.argv[3]
        ymin, ymax, xmin, xmax = map(num, sys.argv[4:8])
        hits = pick(rows, name, None, None, None, None, "eq")
        if ymin is not None:
            hits = [row for row in hits if abs(row["y"] - ymin) < 70]
        if not hits:
            sys.exit(2)
        row = min(hits, key=lambda item: abs(item["y"] - (ymin or 0)))
        ok = True
        if xmin is not None and row["x"] < xmin - 1:
            ok = False
        if xmax is not None and row["x"] + row["w"] > xmax + 1:
            ok = False
        print(f"{row['x']:.1f} {row['w']:.1f} {row['name']}")
        sys.exit(0 if ok else 1)
    elif cmd == "band":
        ymin, ymax, xmin = map(num, sys.argv[3:6])
        for row in rows:
            if row["y"] < ymin or row["y"] > ymax or row["x"] < xmin:
                continue
            if not (16 <= row["h"] <= 46) or row["w"] < 20:
                continue
            print(f"{row['x']:.1f}\t{row['w']:.1f}\t{row['h']:.1f}\t{row.get('on')}\t{row['name']}")
    elif cmd == "has":
        needle = sys.argv[3]
        found = [row for row in rows if needle in (row.get("name") or "")]
        for row in found[:40]:
            print(
                f"{row['x']:.0f},{row['y']:.0f} {row['w']:.0f}x{row['h']:.0f} "
                f"on={row.get('on')} en={row.get('enabled')} {row.get('role', '')} {row['name'][:140]}"
            )
        sys.exit(0 if found else 1)
    elif cmd == "count":
        print(len(rows))
    else:
        sys.exit(2)


if __name__ == "__main__":
    main()
