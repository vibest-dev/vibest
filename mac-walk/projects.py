import json, os, subprocess, sys, time
# projects.py: moves projects of the desktop client by the mouse and says what stands where after each move.
# HAND="<x> <y>" is where the window stands: then MOUSE (hand.swift) moves the system's own mouse; else rune sends the events.
S, SHOTS, HAND = os.environ.get("SOCK", "/tmp/desktop.sock"), os.environ.get("SHOTS", "/tmp"), os.environ.get("HAND")
OX, OY = map(int, HAND.split()) if HAND else (0, 0)
MOUSE = os.environ.get("MOUSE", "/tmp/speed/hand")
failed = 0
def rune(command, *rest):
    ran = subprocess.run(["rune", "inspect", command, "--socket", S, "--compact", *rest], capture_output=True, text=True)
    if ran.returncode: print("rune", command, *rest, ran.stderr, flush=True)
    return ran.stdout
def events(*all):
    rune("input", json.dumps(all)); time.sleep(0.8)
def tree(): return json.loads(rune("tree"))["tree"]
def nodes(all=None):
    def walk(node):
        yield node
        for child in node.get("children") or []: yield from walk(child)
    return list(walk((all or tree())["accessibility"]))
def rect(key):
    for n in nodes():
        if n.get("key") == key: return [round(b) for b in n["bounds"]]
PANE, PANEL = "project-pane-", "panel-of-"
def shown():
    return {names[n["key"][len(PANE):]]: [round(b) for b in n["bounds"]] for n in nodes() if (n.get("key") or "").startswith(PANE)}
def used():
    # The project of the right side.
    return next((names.get(n["key"][len(PANEL):]) for n in nodes() if (n.get("key") or "").startswith(PANEL)), None)
def keyboard():
    # The project whose pane has the keyboard.
    def walk(node, project):
        key = node.get("key") or ""
        if key.startswith(PANE): project = names[key[len(PANE):]]
        if "focused" in (node.get("states") or []): return project
        for child in node.get("children") or []:
            found = walk(child, project)
            if found: return found
    return walk(tree()["accessibility"], None)
def at(r, x=0.5, y=0.5): return (r[0] + r[2] * x, r[1] + r[3] * y)
SIDES = {"left": (0.06, 0.5), "right": (0.94, 0.5), "above": (0.5, 0.1), "below": (0.5, 0.94), "middle": (0.5, 0.5)}
def side(name, where): return at(shown()[name], *SIDES[where])
def row(name): return at(rect("project-" + keys[name]), 0.4)
def title(name): r = rect("project-name-" + keys[name]); return (r[0] + 8, r[1] + r[3] / 2)
def shade(): return [(n.get("name"), [round(b) for b in n["bounds"]]) for n in nodes() if n.get("key") == "drop"]
def no_notes(picture=None):
    # A new cloud Mac shows notes of the system over the right side, which take the mouse.
    if not os.environ.get("CLOUD"): return
    if picture: subprocess.run(["screencapture", "-x", "%s/screen-%s.png" % (SHOTS, picture)])
    subprocess.run(["killall", "NotificationCenter"], capture_output=True); time.sleep(1)
def drag(start, end, drop=True, picture=None):
    if HAND:
        no_notes(picture)
        subprocess.run([MOUSE, "drag", *(str(v) for v in (start[0] + OX, start[1] + OY, end[0] + OX, end[1] + OY))])
    else:
        mid = ((start[0] + end[0]) / 2, (start[1] + end[1]) / 2)
        events({"type": "down", "x": start[0], "y": start[1]}, {"t": 0.05, "type": "move", "x": start[0] + 8, "y": start[1] + 4},
            {"t": 0.2, "type": "move", "x": mid[0], "y": mid[1]}, {"t": 0.3, "type": "move", "x": end[0], "y": end[1]}, {"t": 0.35, "type": "move", "x": end[0] + 1, "y": end[1]})
    time.sleep(0.4)
    seen = shade()
    if picture: shot(picture)
    if drop: release(end)
    return seen
def release(end):
    if HAND: subprocess.run([MOUSE, "up", str(end[0] + OX), str(end[1] + OY)]); time.sleep(0.8)
    else: events({"type": "up", "x": end[0] + 1, "y": end[1]})
def click(point):
    if HAND: subprocess.run([MOUSE, "drag", *(str(v) for v in (point[0] + OX, point[1] + OY, point[0] + OX, point[1] + OY))]); release(point)
    else: events({"type": "tap", "x": point[0], "y": point[1]})
def press(key): events({"type": "tap", "key": key})
def shot(name):
    if HAND: subprocess.run(["screencapture", "-x", "-o", "-l" + os.environ["WINDOW"], "%s/%s.png" % (SHOTS, name)])
    else:
        # rune writes no picture over another.
        if os.path.exists("%s/%s.png" % (SHOTS, name)): os.remove("%s/%s.png" % (SHOTS, name))
        rune("snap", "%s/%s.png" % (SHOTS, name))
def say(name, ok, note=""):
    global failed
    failed += not ok
    print("PASS" if ok else "FAIL", name, note, "|", " ".join("%s%s" % each for each in shown().items()), "| right side:", used(), "| line:", (rect("panel-edge") or [None])[0], "| keyboard:", keyboard(), flush=True)
def beside(a, b, p): return a in p and b in p and 0 < p[b][0] - p[a][0] - p[a][2] <= 7 and p[a][1] == p[b][1]
def over(a, b, p): return a in p and b in p and 0 < p[b][1] - p[a][1] - p[a][3] <= 7 and p[a][0] == p[b][0]

if len(sys.argv) > 2 and sys.argv[1] == "again":
    # After the client was closed and opened: the same as in the file that the walk left.
    old = json.load(open(sys.argv[2])); names = old["names"]; keys = {v: k for k, v in names.items()}
    say("after closing and opening everything stands as before", shown() == old["shown"] and used() == old["used"] and (rect("panel-edge") or [None])[0] == old["line"])
    shot("project-9-opened-again"); sys.exit(failed)

NAMES = sys.argv[1].split(",")
keys = {}
for n in nodes():
    key = n.get("key") or ""
    for name in NAMES:
        if key.startswith("project-environment:") and key.endswith("/" + name): keys[name] = key[len("project-"):]
names = {v: k for k, v in keys.items()}
A, B, C, D = NAMES
print("projects", keys)

press("project-" + keys[A]); line = rect("panel-edge")[0]; alone = shown()
say("one project: no name over its tabs", list(alone) == [A] and rect("project-name-" + keys[A]) is None)
seen = drag(row(B), side(A, "right"), drop=False, picture="project-1-over-the-right-side")
say("while a project is over the right side, that half is shaded", bool(seen) and shown() == alone, str(seen))
release(side(A, "right")); p = shown()
say("from the sidebar to the right side", beside(A, B, p) and used() == B)
panel = rect(PANEL + keys[B])[2]
say("both have at least 400, or the right side is down to 400", min(p[A][2], p[B][2]) >= 400 or panel == 400, "right side %d" % panel)
drag(row(C), side(B, "below")); p = shown()
say("from the sidebar below another one", over(B, C, p) and beside(A, B, p) and p[A][3] > p[B][3])
drag(row(D), side(A, "above")); p = shown()
say("from the sidebar above another one: four on screen", over(D, A, p) and len(p) == 4 and used() == D)
shot("project-2-four")
seen = drag(title(D), side(B, "left"), picture="project-3-moved-by-its-name"); p = shown()
say("moved by its name to the left side of another one, which is shaded", beside(D, B, p) and len(p) == 4 and bool(seen), str(seen))
old = p; seen = drag(title(A), side(C, "middle"), picture="project-4-over-the-middle"); p = shown()
say("in the middle the two change places", p[A] == old[C] and p[C] == old[A], str(seen))
old = p; drag(title(A), side(B, "right"), drop=False)
if HAND: subprocess.run([MOUSE, "key", "53"])
else: events({"type": "key", "name": "Escape"})
time.sleep(0.5); gone = shade(); release(side(B, "right"))
say("Escape ends the drag without a change", shown() == old and not gone)
press("project-out-" + keys[D]); p = shown(); say("the x takes a project out", set(p) == {A, B, C})
press("project-out-" + keys[C]); old = shown(); say("and another one", set(old) == {A, B})
seen = drag(row(C), side(B, "middle")); p = shown()
say("from the sidebar in the middle: it takes that place", set(p) == {A, C} and p[C] == old[B], str(seen))
drag(row(B), side(C, "right")); old = shown()
for name in (A, B, C):
    click(side(name, "middle")); say("a click in %s: the right side is its own, nothing moves" % name, used() == name and shown() == old and keyboard() == name)
r = rect(PANEL + keys[C]); click(at(r, 0.5, 0.85)); say("a click at the right leaves the project in use", used() == C)
edge = next(n for n in nodes() if (n.get("key") or "").startswith("project-edge-")); x = edge["bounds"]
wide = x[2] < x[3]; start = at(x, 0.5, 0.3); drag(start, (start[0] + 60, start[1]) if wide else (start[0], start[1] + 60)); p = shown()
say("a line between two is dragged", p != old and len(p) == 3); old = p
press("project-zoom-" + keys[A]); p = shown(); say("maximized", list(p) == [A] and p[A][2] * p[A][3] > old[A][2] * old[A][3]); shot("project-5-maximized")
press("project-zoom-" + keys[A]); say("restored", shown() == old)
r = rect("panel-edge"); start = (r[0] + r[2] / 2, r[1] + r[3] / 2); drag(start, (start[0] - 60, start[1])); now = rect("panel-edge")[0]
say("the line to the right side is dragged", abs(now - r[0] + 60) <= 3); old = shown()
click(side(B, "middle")); say("it stays when another project is in use", rect("panel-edge")[0] == now and used() == B)
press("project-" + keys[D]); say("a project that is not on screen shows alone, with the line it had", list(shown()) == [D] and rect("panel-edge")[0] == line); shot("project-6-alone")
press("project-" + keys[C]); say("the others come back as they were", shown() == old and used() == C and rect("panel-edge")[0] == now)
events({"type": "secondary-click", "key": "project-" + keys[D]}); shot("project-7-menu"); press("project-menu-below"); p = shown()
say("Open below in the menu, and the line to the right side stays", over(C, D, p) and used() == D and rect("panel-edge")[0] == now)
press("project-out-" + keys[D]); say("after it is taken out the one before is in use", used() == C)
events({"type": "secondary-click", "key": "project-" + keys[D]}); press("project-menu-right"); p = shown()
say("Open to the right in the menu", beside(C, D, p) and used() == D)
events({"type": "tap", "key": "project-" + keys[A]}); say("a click in the sidebar on one of them: it is in use, nothing moves", shown() == p and used() == A)
shot("project-8-the-end")
json.dump({"shown": shown(), "used": used(), "line": rect("panel-edge")[0], "names": names}, open(os.environ.get("LEFT", "/tmp/projects.json"), "w"))
print("WALK DONE,", failed, "failed", flush=True)