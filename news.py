# What the window was built for while text arrived: python3 news.py desktop.log
import collections, sys

lines = [line.split() for line in open(sys.argv[1], errors="replace")]
lives = [at for at, word in enumerate(lines) if word[:2] == ["STORE", "live"]]
if len(lives) < 10:
    sys.exit(f"text arrived only {len(lives)} times")
part = lines[lives[0] : lives[-1] + 1]
times = [float(word[2]) for word in part if word[:1] == ["POLL"] and len(word) == 3]
took = times[-1] - times[0]
builds = sum(word[:1] == ["BUILD"] for word in part)
print(f"NEWS text arrived {len(lives)} times in {took:.0f} s; the window was built {builds} times, {builds / took:.1f} a second")
print("NEWS polls with news:", collections.Counter(int(word[1]) for word in part if word[:1] == ["POLL"] and len(word) == 3).most_common())
print("NEWS what the store took:", collections.Counter(" ".join(word[1:]) for word in part if word[:1] == ["STORE"]).most_common())
