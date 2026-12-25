# use.py <what> <seconds> <pid>: processor of an app and of the system's drawing over that time, and the app's memory.
import re, subprocess, sys, time
what, wait, pid = sys.argv[1], float(sys.argv[2]), sys.argv[3]
def ps(*with_):
    return subprocess.run(["ps", *with_], capture_output=True, text=True).stdout
def seconds(process):
    at = ps("-o", "time=", "-p", process).strip()
    total = 0.0
    for part in at.replace("-", ":").split(":"):
        total = total * 60 + float(part or 0)
    return total
server = next(line.split()[0] for line in ps("-A", "-o", "pid=,comm=").splitlines() if line.endswith("/WindowServer"))
names = {"app": pid, "WindowServer": server}
before = {name: seconds(of) for name, of in names.items()}
began = time.time()
time.sleep(wait)
took = time.time() - began
used = ", ".join("%s %.1f%%" % (name, (seconds(of) - before[name]) / took * 100) for name, of in names.items())
found = subprocess.run(["footprint", pid], capture_output=True, text=True).stdout
memory = re.search(r"Footprint: *([0-9.]+ *[KMG]B)", found) or re.search(r"phys_footprint: *([0-9.]+ *[KMG]B)", found)
peak = re.search(r"phys_footprint_peak: *([0-9.]+ *[KMG]B)", found)
print("USE %s: %s, memory %s, most so far %s" % (what, used, memory.group(1) if memory else found[:200], peak.group(1) if peak else "?"))
