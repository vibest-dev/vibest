import subprocess
import sys
import time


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
elif args[0] == "double":
    px, py = round(float(args[1])), round(float(args[2]))
    x("mousemove", "--sync", px, py)
    time.sleep(0.22)
    x("mousedown", "1")
    time.sleep(0.04)
    x("mouseup", "1")
    time.sleep(0.08)
    x("mousedown", "1")
    time.sleep(0.04)
    x("mouseup", "1")
elif args[0] == "key":
    name = {
        "0": "a",
        "9": "v",
        "13": "w",
        "36": "Return",
        "48": "Tab",
        "51": "BackSpace",
        "53": "Escape",
        "123": "Left",
        "124": "Right",
        "125": "Down",
        "126": "Up",
    }.get(args[1], args[1])
    if len(args) > 2 and args[2] in ("cmd", "ctrl", "command"):
        name = "ctrl+" + name
    x("key", name)
elif args[0] == "type":
    text = " ".join(args[1:])
    x("type", "--clearmodifiers", "--delay", "20", "--", text)
elif args[0] == "scroll":
    px, py, ticks = round(float(args[1])), round(float(args[2])), int(args[3])
    x("mousemove", "--sync", px, py)
    time.sleep(0.12)
    btn = "5" if ticks > 0 else "4"
    x("click", "--repeat", abs(ticks), "--delay", "40", btn)
elif args[0] == "where":
    g = dict(l.split("=") for l in x("getmouselocation", "--shell").split() if "=" in l)
    print(g["X"], g["Y"])
elif args[0] == "screen":
    print(x("getdisplaygeometry").strip())
elif args[0] == "place":
    x("windowactivate", "--sync", args[1])
    x("windowsize", "--sync", args[1], args[2], args[3])
    x("windowmove", args[1], 20, 10)
