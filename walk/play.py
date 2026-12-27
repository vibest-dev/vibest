import json, os, signal, subprocess, time, traceback

from ui import ENTER, ESC, HOME, MAC, OUT, WALK, ax, click, go, key, place, pt, sh, start_app, typed, win

SCENE = os.environ["SCENE"]
REPO, REPO2 = f"{HOME}/repo", f"{HOME}/repo-2"
WAIT = 20
wrong = []


def expired(_signum, _frame):
    raise SystemExit("the scene took over 5 minutes")


signal.signal(signal.SIGALRM, expired)
signal.alarm(300)


def check(what, good):
    print("   ok  " if good else "   WRONG", what, flush=True)
    if not good:
        wrong.append(what)


def vibest(*args, cwd=REPO):
    said = sh("vibest", *args, cwd=cwd)
    print("   $ vibest", *args, "\n    ", said[:3000], flush=True)
    return said


def picture(name):
    path = f"{OUT}/{SCENE}-{name}.png"
    said = sh("screencapture", "-x", path) if MAC else sh("import", "-window", "root", path)
    print("   picture", os.path.basename(path), said, flush=True)
    return path


def middle(*offsets):
    return [(win["w"] // 2 + x, win["h"] // 2 + y) for x, y in offsets]


def card():
    return middle((0, -90), (-150, 20), (0, 77), (100, 110), (180, 160), (207, -122), (180, 90), (180, 135), (180, 180))


def page():
    return [(420, win["h"] // 2), (330, win["h"] // 2 + 83), (400, win["h"] // 2 + 83), (690, win["h"] // 2 + 83), (500, win["h"] // 2 + 40)]


def side():
    return [(150, 66), (150, 110), (150, 150), (150, 182), (234, 182)]


def find(name, spots, start=False, wait=WAIT):
    end = time.time() + wait
    seen = set()
    while True:
        for x, y in spots:
            go(win["x"] + x, win["y"] + y, 60, 250)
            for r in ax():
                seen.add(r["name"][:60])
                if r["name"].startswith(name) if start else r["name"] == name:
                    return r
            if time.time() > end:
                raise LookupError(f"nothing is called {name!r}; there are: " + "; ".join(sorted(seen))[:1500])


def there(name, spots, start=False, wait=WAIT):
    try:
        return find(name, spots, start, wait)
    except LookupError as error:
        print("  ", error)
        return None


def press(name, spots, start=False, wait=WAIT):
    click(find(name, spots, start, wait))


def start_spots():
    return middle((0, -60), (130, 0), (0, 0), (20, 20), (130, 40))


def escape_closes():
    find("Change folder", card())
    typed("abc")
    key(ENTER)
    time.sleep(2)
    picture("02-typed-with-card")
    check("typing with the card open starts nothing", sessions(REPO) == [])
    check("the card is still there", there("Change folder", card()) is not None)
    key(ESC)
    time.sleep(1.5)
    picture("02-after-escape")
    check("Escape closes the card", there("Change folder", card(), wait=3) is None)


def dark(path, x, y):
    said = sh("convert", path, "-crop", f"1x1+{win['x'] + x}+{win['y'] + y}", "-colorspace", "Gray", "-format", "%[fx:mean]", "info:")
    return float(said) < 0.3


def open_vibest():
    start_app()
    place()
    time.sleep(2)
    x, y = win["w"] // 2, win["h"] // 2
    before = picture("00-herdr")
    if not MAC:
        check("Welcome to Herdr is open", dark(before, x + 243, y + 271))
    go(win["x"] + x + 305, win["y"] + y - 273)
    pt("path", "down", "up")
    time.sleep(1.5)
    after = picture("01-welcome-closed")
    if not MAC:
        check("its × closed it", not dark(after, x + 243, y + 271))
    print("   ", sh("herdr-app", "do", "layout.switch", "--name", "vibest"))
    time.sleep(3)


def sessions(cwd):
    said = json.loads(subprocess.run(["vibest", "api", "session.list"], cwd=cwd, capture_output=True, text=True, timeout=WAIT).stdout)
    return said["data"]


def started(cwd, agent):
    end = time.time() + WAIT
    while not sessions(cwd) and time.time() < end:
        time.sleep(1)
    rows = sessions(cwd)
    print("   sessions", json.dumps(rows)[:2500])
    vibest("ls", cwd=cwd)
    check(f"one conversation in {os.path.basename(cwd)}", len(rows) == 1)
    check(f"its role is {agent}", [r.get("agent") for r in rows] == [agent])
    return rows


def opened(cwd):
    rows = started(cwd, "coordinator")
    check("it is called Vibest/" + os.path.basename(cwd), [r["title"] for r in rows] == ["Vibest/" + os.path.basename(cwd)])
    time.sleep(6)
    picture("09-conversation")
    check("the card is gone", there("Change folder", card(), wait=3) is None)
    asked = os.path.exists(f"{OUT}/model.log")
    check("nothing was said to the coding agent", not asked)
    vibest("project", "ls")


def choose_folder(path):
    time.sleep(3)
    picture("03-folder-window")
    if MAC:
        key("g", "command", "shift")
        time.sleep(1)
        typed(path)
        picture("04-folder-typed")
        key(ENTER)
        time.sleep(1.5)
        press("Choose", middle((0, 0)))
    else:
        go(230, 98)
        pt("path", "down", "up")
        time.sleep(1.5)
        picture("03-folder-home")
        name = os.path.basename(path)
        places = sh("/usr/bin/python3", f"{WALK}/row.py", name).splitlines()
        print("   rows called", name, places)
        go(*(map(int, places[0].split()) if places else (400, 214)))
        pt("path", "down", "up")
        time.sleep(0.7)
        picture("04-folder-row")
        go(1217, 837)
        pt("path", "down", "up")
    time.sleep(2)
    picture("05-folder-chosen")


def start():
    find("Change folder", card())
    picture("02-card")
    check("Pi can be chosen", there("Use Pi", card(), wait=5) is not None)
    press("Start", card())
    opened(REPO)


def clones():
    find("Change folder", card())
    picture("02-card")
    press("Change folder", card())
    choose_folder(REPO2)
    press("Start", card())
    opened(REPO2)
    check("no conversation in repo", sessions(REPO) == [])
    places = [os.path.realpath(f"/proc/{pid}/cwd") for pid in sh("pgrep", "-f", "pi-coding-agent|bin/pi|^pi").split()]
    print("   folders of Pi", places)
    check("Pi runs in repo-2 and not in repo", REPO2 in places and REPO not in places)


def new_session():
    escape_closes()
    press("New session in repo", side())
    time.sleep(1)
    picture("02-plus")
    press("Start with a task", [(280, 230), (330, 260), (330, 300), (330, 380), (330, 440)], start=True)
    time.sleep(1)


def send(agent):
    go(win["x"] + 420, win["y"] + win["h"] // 2 + 10)
    pt("path", "down", "up")
    typed("Hello")
    picture("05-typed")
    press("Send", page())
    started(REPO, agent)
    time.sleep(4)
    picture("09-conversation")


def planner():
    new_session()
    check("the button says coordinator", there("Choose role coordinator", page()) is not None)
    press("Choose role", page(), start=True)
    time.sleep(1)
    picture("03-roles")
    press("Select planner", [(400, y) for y in range(300, 800, 60)])
    time.sleep(1)
    picture("04-planner")
    check("the button says planner", there("Choose role planner", page()) is not None)
    send("planner")


def reviewer():
    new_session()
    picture("03-page")
    check("the button says reviewer", there("Choose role reviewer", page()) is not None)
    send("reviewer")


def attention():
    find("Start Vibest", card())
    picture("02-card")
    key(ESC)
    time.sleep(1)
    picture("03-page")
    check("the page has Start Vibest", there("Start Vibest", start_spots()) is not None)
    check("the sidebar does not say it too", there("Not connected to vibest", side(), wait=3) is None)
    press("Attention", side())
    time.sleep(1)
    picture("04-attention")
    note = there("Not connected to vibest", side())
    check("the sidebar says Not connected to vibest", note is not None)
    check("Start Vibest is not shown", there("Start Vibest", start_spots(), wait=3) is None)
    if note is None:
        return
    click(note)
    time.sleep(1)
    picture("05-back")
    press("Start Vibest", start_spots())
    time.sleep(1)
    picture("06-starting")
    check("the page goes on to Choose folder", there("Choose folder", middle((130, -60), (130, 0), (130, 40))) is not None)
    picture("07-ready")


def mac():
    picture("02-card")
    press("Choose folder", card())
    choose_folder(REPO)
    check("the card shows the folder", there("Change folder", card()) is not None)
    press("Update Claude Code", card())
    time.sleep(2)
    typed("walk")
    key(ENTER)
    time.sleep(1)
    picture("06-terminal")
    find("Close", middle((300, -165)))
    closes = [r for r in ax() if r["name"] == "Close" and r["x"] > win["x"] + win["w"] // 2]
    print("   Close", closes)
    click(max(closes, key=lambda r: r["x"]))
    time.sleep(1)
    picture("07-terminal-closed")
    check("the card is still there with its folder", there("Change folder", card()) is not None)
    press("Start", card())
    opened(REPO)


try:
    print("--", SCENE)
    if SCENE == "reviewer":
        vibest("config", "set", "defaultVibestAgent", "reviewer")
        print("   vibest.json", open(f"{HOME}/.vibest/vibest.json").read())
    if SCENE != "attention":
        vibest("server", "start")
    if SCENE not in ("attention", "mac"):
        vibest("project", "add")
    if SCENE == "clones":
        vibest("project", "add", cwd=REPO2)
    open_vibest()
    {"start": start, "clones": clones, "planner": planner, "reviewer": reviewer, "attention": attention, "mac": mac}[SCENE]()
except Exception as error:
    traceback.print_exc()
    wrong.append(f"{type(error).__name__} {str(error)[:300]}")
    picture("wrong")

print("-- wrong:", "; ".join(wrong) or "nothing")
raise SystemExit(1 if wrong else 0)
