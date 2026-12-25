# way.py: where a key spends its time in a build that notes it (branch desktop/rune-speed-way), after "speed seen".
import bisect
def read(name): return open("/tmp/speed/" + name).read().split("\n")
posted = [float(x) for x in read("posted.txt") if x]
steps = {"window": [], "worker": [], "written": []}
for line in read("way.txt"):
    if line: steps[line.split()[0]].append(float(line.split()[1]))
steps["heard"] = [float(x) for x in read("heard.txt") if x]
legs, names = {}, ["window", "worker", "written", "heard"]
for n, at in enumerate(posted):
    until, last, end = (posted + [at + 1])[n + 1], at, None
    for name in names:
        k = bisect.bisect_left(steps[name], last - 0.0002)
        if k == len(steps[name]) or steps[name][k] >= until: break
        legs.setdefault(name, []).append((steps[name][k] - last) * 1000)
        last = steps[name][k]
for name in names:
    all = sorted(legs.get(name, []))
    if all: print("WAY to %-8s %d of %d: middle %.1f ms, 95th %.1f, worst %.1f" % (name, len(all), len(posted), all[len(all) // 2], all[int(len(all) * 0.95)], all[-1]))
    else: print("WAY to %s: nothing" % name)
