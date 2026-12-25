# frames.py <log> <first line> <last line>: what Rune says about each picture it drew (RUNE_FRAME_LOG) between two lines.
import json, sys
from collections import Counter
rows = [json.loads(line) for line in open(sys.argv[1]).read().splitlines()[int(sys.argv[2]):int(sys.argv[3])]]
if len(rows) < 3:
    print("FRAMES only %d" % len(rows)); sys.exit()
span = (rows[-1]["t"] - rows[0]["t"]) / 1e9
print("FRAMES %.0f a second, %d in %.1f s; the main thread is inside them %.0f%% of the time" % (len(rows) / span, len(rows), span, sum(r["total"] for r in rows) / 1e7 / span))
def at(all, share):
    return sorted(all)[int((len(all) - 1) * share)] / 1e6
for name in "prebuild acquire build view commit layout text paint apply upload encode submit present total cpu input wake".split():
    all = [r.get(name) or 0 for r in rows]
    print("  %-9s middle %.1f ms, 95th %.1f, worst %.1f" % (name, at(all, 0.5), at(all, 0.95), at(all, 1)))
gaps = [b["t"] - a["t"] for a, b in zip(rows, rows[1:])]
print("  between two: middle %.1f ms, 95th %.1f" % (at(gaps, 0.5), at(gaps, 0.95)))
print("  wakes a frame: %.1f" % (sum(r["wakes"] for r in rows) / len(rows)))
def most(what, words):
    found = Counter(word for r in rows for word in words(r))
    print("  %s: %s" % (what, "; ".join("%s %d%%" % (word[-110:], count * 100 / len(rows)) for word, count in found.most_common(9)) or "-"))
for name in ("asked", "wakers", "why", "next", "loops"):
    most(name, lambda r: r.get(name) or [])
most("whole window, because", lambda r: [r["whole"]] if r.get("whole") else [])
most("only its loops", lambda r: ["yes"] if r.get("looped") is not None else [str(r.get("loop_why"))])
most("nodes", lambda r: [str(r["nodes"])])
