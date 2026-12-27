import subprocess, sys, time

# The Linux twin of pt.swift, over xdotool.
def x(*a):
    return subprocess.run(["xdotool", *map(str, a)], capture_output=True, text=True).stdout


args = sys.argv[1:]
if args[0] == "win":
    ids = x("search", "--onlyvisible", "--class", "herdr").split()
    best = None
    for i in ids:
        g = dict(l.split("=") for l in x("getwindowgeometry", "--shell", i).split() if "=" in l)
        if int(g.get("HEIGHT", 0)) >= 200:
            info = subprocess.run(["xwininfo", "-id", i], capture_output=True, text=True).stdout
            left, top = (info.split("Absolute upper-left %s:" % k)[1].split()[0] for k in "XY")
            best = (i, left, top, g["WIDTH"], g["HEIGHT"], 0)
    if best:
        print(*best)
elif args[0] == "path":
    g = dict(l.split("=") for l in x("getmouselocation", "--shell").split() if "=" in l)
    at = (float(g["X"]), float(g["Y"]))
    for step in args[1:]:
        if step in ("down", "up", "rdown", "rup"):
            x("mousedown" if step.endswith("down") else "mouseup", 3 if step[0] == "r" else 1)
            time.sleep(0.06)
            continue
        px, py, ms, hold = map(float, step.split(","))
        n = max(1, int(ms / 12))
        start = at
        for i in range(1, n + 1):
            at = (start[0] + (px - start[0]) * i / n, start[1] + (py - start[1]) * i / n)
            x("mousemove", round(at[0]), round(at[1]))
            time.sleep(0.01)
        time.sleep(hold / 1000)
elif args[0] == "key":
    name = {"0": "a", "11": "ctrl+shift+b", "36": "Return", "48": "Tab", "53": "Escape", "125": "Down"}.get(args[1], args[1])
    if len(args) > 2 and args[2] in ("cmd", "ctrl", "command"):
        name = "ctrl+" + name
    x("key", name)
elif args[0] == "type":
    x("type", "--delay", "30", "--", args[1])
elif args[0] == "scroll":
    for _ in range(abs(int(args[1])) // 40):
        x("click", 4 if int(args[1]) > 0 else 5)
        time.sleep(0.02)
elif args[0] == "where":
    g = dict(l.split("=") for l in x("getmouselocation", "--shell").split() if "=" in l)
    print(g["X"], g["Y"])
elif args[0] == "screen":
    print(x("getdisplaygeometry").strip())
elif args[0] == "place":
    x("windowactivate", "--sync", args[1])
    x("windowsize", "--sync", args[1], args[2], args[3])
    x("windowmove", args[1], 0, 0)
