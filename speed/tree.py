# tree.py <file of sample> <least share>: the call tree without what is under that share of its thread, and what is on top.
import re, sys
least, total, out = float(sys.argv[2]), 1, []
text = open(sys.argv[1], errors="replace").read()
graph, _, rest = text.partition("Total number in stack")
for line in graph.splitlines():
    found = re.match(r"^([ +!:|]*)(\d+) (.*)$", line)
    if not found:
        continue
    depth, count, name = len(found.group(1)), int(found.group(2)), found.group(3)
    if "Thread_" in name:
        total = count
    if count >= total * least:
        name = re.sub(r"  \(in ([^)]*)\).*", r" [\1]", name)
        name = re.sub(r"::h[0-9a-f]{16}|\$u7b\$\$u7b\$closure\$u7d\$\$u7d\$", "", name)
        out.append("%s%d %s" % (" " * min(depth // 2, 60), count, name[:120]))
print("\n".join(out)[:14000])
top = rest.partition("Sort by top of stack")[2]
print("TOP" + "\n".join(line[:140] for line in top.splitlines()[:28]))
