import json, os, subprocess, sys, time, traceback

OUT, WALK = os.environ["OUT"], os.environ["WALK"]
MAC = sys.platform == "darwin"
PT = ["/tmp/walk/pt"] if MAC else ["/usr/bin/python3", f"{WALK}/pt.py"]
AX = ["/tmp/walk/ax"] if MAC else ["/usr/bin/python3", f"{WALK}/ax.py"]
HOME = os.path.expanduser("~")
win = {}


def sh(*args, cwd=None, wait=60):
    done = subprocess.run([str(a) for a in args], cwd=cwd, capture_output=True, text=True, timeout=wait, stdin=subprocess.DEVNULL)
    return (done.stdout + done.stderr).strip()


def pt(*args):
    return sh(*PT, *args)


def find_window():
    for _ in range(20):
        parts = pt("win").split()
        if len(parts) == 6:
            win.update(zip(("id", "x", "y", "w", "h", "pid"), map(int, parts)))
            return
        time.sleep(1)
    raise RuntimeError("no window")


def events(line):
    return sh("osascript", "-e", 'tell application "System Events" to ' + line)


def key(what, *mods):
    if not MAC:
        pt("key", what)
        time.sleep(0.6)
        return
    using = " using {" + ", ".join(m + " down" for m in mods) + "}" if mods else ""
    said = events((f"key code {what}" if isinstance(what, int) else 'keystroke "' + what + '"') + using)
    if said:
        print("   keys said:", said[:200])
    time.sleep(0.6)


ENTER, ESC, DOWN = 36, 53, 125


def typed(text):
    if MAC:
        said = events(f'keystroke "{text}"')
        if said:
            print("   typing said:", said[:200])
    else:
        pt("type", text)
    time.sleep(0.8)


def ax():
    done = subprocess.run([*AX, str(win["pid"]), str(win["x"]), str(win["y"])], capture_output=True, text=True, timeout=60)
    ax.said = done.stderr.strip()
    rows = [json.loads(line) for line in done.stdout.splitlines()]
    return [r for r in rows if r["y"] >= win["y"] - 1 and r["w"] > 0 and r["h"] > 0]


# Herdr tells the names only of what it drew last, so the pointer passes over a part before its names are read.
def passing(spots, wanted):
    rows = []
    for x, y in spots * 3:
        go(win["x"] + x, win["y"] + y, 60, 300)
        rows = ax()
        if any(r["name"] in wanted for r in rows):
            break
    return rows


def side_rows():
    rows = passing([(150, 60), (150, 100)], ("Attention",))
    rows = [r for r in rows if r["x"] - win["x"] < 270 and r["x"] + r["w"] - win["x"] <= 275]
    return sorted(rows, key=lambda r: (r["y"], r["x"]))


def show(note=""):
    rows = side_rows()
    print("   sidebar", note, "|", " | ".join(f"{r['name']} @{r['y'] - win['y']:.0f}" for r in rows if r["role"] != "AXWindow"))
    return [r["name"] for r in rows]


def at(name, start=False, menu=False, left=False, wait=8):
    end = time.time() + wait
    while True:
        if left:
            rows = side_rows()
        elif menu:
            rows = ax()
            if not any("menu" in r["role"].lower() for r in rows):
                x, y = map(float, pt("where").split())
                go(x + 12, y + 8, 60, 200)
                rows = ax()
        else:
            rows = panel()
        for r in rows:
            fits = r["name"].startswith(name) if start else r["name"] == name
            if fits and r["w"] > 0 and (not menu or "menu" in r["role"].lower()) and (not left or r["x"] - win["x"] < 270):
                return r
        if time.time() > end:
            raise LookupError(f"nothing is called {name!r}; there are: " + "; ".join(sorted({r["name"][:40] for r in rows}))[:1500])
        time.sleep(0.4)


def panel():
    return passing([(win["w"] - 70, 27), (win["w"] - 100, 27)], ("Enter full screen", "Exit full screen"))


def point(r, dx=None):
    return r["x"] + (r["w"] / 2 if dx is None else dx), r["y"] + r["h"] / 2


def go(x, y, glide=200, hold=250):
    pt("path", f"{x},{y},{glide},{hold}")


def click(r, right=False, dx=None):
    go(*point(r, dx))
    pt("path", *(("rdown", "rup") if right else ("down", "up")))
    time.sleep(0.9)


def away():
    go(win["x"] + 640, win["y"] + 640, 100, 700)


def row(name, **kw):
    return at(name, left=True, **kw)


def pick(label):
    click(at(label, start=True, menu=True))


def shot(name, keep=False):
    if not keep:
        away()
    if MAC:
        said = sh("screencapture", "-x", "-o", "-l", win["id"], f"{OUT}/{name}.png")
    else:
        said = sh("import", "-window", "root", "-crop", f"{win['w']}x{win['h']}+{win['x']}+{win['y']}", "+repage", f"{OUT}/{name}.png")
    print("   picture", name, said)


def step(title):
    def run(body):
        print("--", title)
        try:
            body()
        except Exception as error:
            print("   FAILED", type(error).__name__, str(error)[:1800])
            print("   ", traceback.format_exc().splitlines()[-4].strip())
            shot(title.split()[0] + "-error", keep=True)
            key(ESC)
        return body
    return run


def start_app():
    with open(f"{OUT}/herdr-app.log", "a") as log:
        subprocess.Popen(["herdr-app"], stdout=log, stderr=log, stdin=subprocess.DEVNULL, start_new_session=True)
    find_window()
    time.sleep(3)


def place():
    find_window()
    wide, high = map(int, pt("screen").split())
    WIDTH, HEIGHT = min(1440, wide), min(860, high - 40)
    print("   screen", wide, "x", high)
    if not MAC:
        pt("place", win["id"], WIDTH, HEIGHT)
        time.sleep(5)
        find_window()
        print("   window", win)
        return
    who = f"tell (first process whose unix id is {win['pid']})"
    print(sh("osascript", "-e", f'tell application "System Events" to {who}', "-e", "set frontmost to true", "-e", "set position of window 1 to {0, 30}", "-e", f"set size of window 1 to {{{WIDTH}, {HEIGHT}}}", "-e", "get size of window 1", "-e", "end tell"))
    time.sleep(5)
    find_window()
    print("   window", win)


def unfold(name, member):
    if not any(r["name"] == member for r in side_rows()):
        click(row(f"Project {name}"), dx=60)


def pinned(member, want):
    click(row(member), right=True)
    pick("Pin" if want else "Unpin")
    time.sleep(0.8)


CENTER = [(322, 513), (322, 478), (420, 560), (500, 440), (660, 430), (660, 300), (720, 380), (900, 430)]
PANEL = [(1370, 27), (1400, 62), (1095, 62), (1095, 140), (1095, 300), (1095, 440), (1095, 474)]
DESK = [(420, 140), (420, 200), (690, 218), (760, 300), (760, 400), (900, 520), (900, 700)]


# A control right of the sidebar, found by passing the pointer over the parts that may hold it.
def hunt(name, spots, start=False, wait=12):
    end = time.time() + wait
    seen = set()
    while True:
        for x, y in spots:
            go(win["x"] + x, win["y"] + y, 60, 300)
            rows = [r for r in ax() if r["x"] - win["x"] > 255]
            seen |= {r["name"][:60] for r in rows}
            for r in rows:
                if r["name"].startswith(name) if start else r["name"] == name:
                    return r
        if time.time() > end:
            raise LookupError(f"nothing is called {name!r}; there are: " + "; ".join(sorted(seen))[:1800])


def of(name, start=False):
    return next(r for r in ax() if (r["name"].startswith(name) if start else r["name"] == name))


def side(words, wait=20):
    end = time.time() + wait
    while True:
        rows = side_rows()
        for r in rows:
            if words in r["name"]:
                return r
        if time.time() > end:
            raise LookupError(f"no row says {words!r}; there are: " + "; ".join(r["name"] for r in rows))
        time.sleep(0.5)


def middle():
    return sorted({r["name"][:90] for r in ax() if r["x"] - win["x"] > 255})


def wake():
    spots = [
        (win["w"] - 36, 27),
        (win["w"] - 70, 27),
        (win["w"] - 180, 27),
        (win["w"] - 70, 40),
        (win["w"] - 180, 80),
        (win["w"] - 220, 160),
        (win["w"] - 220, 280),
        (win["w"] - 220, 360),
        (win["w"] - 220, 440),
        (win["w"] - 120, 520),
    ]
    passing(spots, ("Library", "Add panel tab", "Refresh library", "Sort by Name", "interrupted", "Copy details", "Agents", "Files", "Changes"))
    return ax()


def panel_spots():
    spots = []
    left = 760 if win["w"] > 1100 else max(280, win["w"] // 2)
    for y in (27, 40, 90, 180, 280, 360, 440, 540, 660):
        for x in range(left, win["w"] - 16, 90):
            spots.append((x, y))
    return spots


def see(name, start=False, wait=12):
    rows = [r for r in wake() if (r["name"].startswith(name) if start else r["name"] == name) and r["x"] - win["x"] > 255]
    if rows:
        return rows[0]
    return hunt(name, panel_spots(), start=start, wait=wait)


def click_name(name, start=False, wait=12):
    click(see(name, start=start, wait=wait))
