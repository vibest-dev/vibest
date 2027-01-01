# use.py <what> <seconds> <pid>: processor of an app and of the system's drawing over that time, and the app's memory.
import json, re, subprocess, sys, time

what, wait, pid = sys.argv[1], float(sys.argv[2]), sys.argv[3]


def ps(*with_):
    return subprocess.run(["ps", *with_], capture_output=True, text=True).stdout


def seconds(process):
    at = ps("-o", "time=", "-p", process).strip()
    total = 0.0
    for part in at.replace("-", ":").split(":"):
        total = total * 60 + float(part or 0)
    return total


def parse_mb(m):
    if not m:
        return None
    val, unit = float(m.group(1)), m.group(2).upper()
    if unit == "GB":
        return val * 1024.0
    if unit == "KB":
        return val / 1024.0
    return val


server = next(line.split()[0] for line in ps("-A", "-o", "pid=,comm=").splitlines() if line.endswith("/WindowServer"))
names = {"app": pid, "WindowServer": server}
before = {name: seconds(of) for name, of in names.items()}
began = time.time()
time.sleep(wait)
took = time.time() - began
cpu = {name: round((seconds(of) - before[name]) / took * 100.0, 2) for name, of in names.items()}
rss_kib = int(ps("-o", "rss=", "-p", pid).strip() or "0")
found = subprocess.run(["footprint", pid], capture_output=True, text=True).stdout
m_mem = re.search(r"Footprint:\s*([0-9.]+)\s*([KMG]B)", found) or re.search(
    r"phys_footprint:\s*([0-9.]+)\s*([KMG]B)", found
)
m_peak = re.search(r"phys_footprint_peak:\s*([0-9.]+)\s*([KMG]B)", found)
out = {
    "what": what,
    "app_cpu_pct": cpu["app"],
    "windowserver_cpu_pct": cpu["WindowServer"],
    "footprint_mb": round(parse_mb(m_mem), 1) if m_mem else None,
    "footprint_peak_mb": round(parse_mb(m_peak), 1) if m_peak else None,
    "rss_mb": round(rss_kib / 1024.0, 1),
}
print("USE_JSON " + json.dumps(out))
