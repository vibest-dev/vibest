# What the frames of a minute were built for: python3 frames.py frames.jsonl desktop.log
import collections, json, sys

frames, news, store = [], [], collections.Counter()
for line in open(sys.argv[1]):
    try:
        frames.append(json.loads(line))
    except ValueError:
        pass
lives = []
for line in open(sys.argv[2], errors="replace"):
    word = line.split()
    if word[:1] == ["POLL"] and len(word) == 3:
        news.append((int(word[1]), float(word[2])))
    if word[:2] == ["STORE", "live"] and news:
        lives.append(news[-1][1])
if not lives:
    sys.exit("no text arrived")
# The clock of the polls is the number of the frame over 60.
first, last = lives[0], lives[-1]
took = last - first
print(f"text arrived {len(lives)} times in {took:.0f} s")
now = 0.0
for line in open(sys.argv[2], errors="replace"):
    word = line.split()
    if word[:1] == ["POLL"] and len(word) == 3:
        now = float(word[2])
    if word[:1] == ["STORE"] and first <= now <= last:
        store[" ".join(word[1:])] += 1
busy = [f for f in frames if "k" in f and first <= f["k"] / 60 <= last]
built = [f for f in busy if f.get("commits")]
total = sum(f.get("cpu_ms") or 0 for f in busy)
print(f"{len(busy)} frames, {len(built)} built the window, {total / 1000:.1f} s of CPU = {total / took / 10:.1f} % of one core")
print("polls that had news:", collections.Counter(at for at, t in news if first <= t <= last).most_common())
print("what the store took:", store.most_common())
by = collections.defaultdict(list)
for f in busy:
    by["+".join(f.get("why") or []) if f.get("commits") else "not built"].append(f)
for why, some in sorted(by.items(), key=lambda pair: -sum(f.get("cpu_ms") or 0 for f in pair[1])):
    part = lambda name: sum(f.get(name) or 0 for f in some) / len(some)
    print(f"{why or 'no reason'}: {len(some)} frames, {part('cpu_ms'):.2f} ms each; view {part('view_cpu'):.2f}, commit {part('commit_cpu'):.2f}, layout {part('layout_cpu'):.2f}, text {part('text_cpu'):.2f}, paint {part('paint_cpu'):.2f}, apply {part('apply_cpu'):.2f}; {part('allocations'):.0f} allocations")
