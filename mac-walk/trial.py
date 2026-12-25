import json, os, subprocess, sys, time
# trial.py: projects, terminals and the right side of the desktop client, split at the same time, moved by the mouse.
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
def page():
    found = {}
    def walk(node):
        if node.get("key"): found.setdefault(node["key"], node)
        for child in node.get("children") or []: walk(child)
    walk(json.loads(rune("tree"))["tree"]["accessibility"])
    return found
def of(prefix, all=None):
    all = all or page()
    keys = [k for k in all if k.startswith((prefix + "terminal:", prefix + "session:"))]
    return {k[len(prefix):]: [round(n) for n in all[k]["bounds"]] for k in keys}
def row(): t = of("tab-"); return sorted(t, key=lambda k: t[k][0])
def panes(): return of("pane-")
def keyboard():
    def walk(node, pane):
        key = node.get("key") or ""
        if key.startswith(("pane-terminal:", "pane-session:")): pane = key[5:]
        if node.get("role") == "terminal" and "focused" in (node.get("states") or []): return pane
        for child in node.get("children") or []:
            found = walk(child, pane)
            if found: return found
    return walk(json.loads(rune("tree"))["tree"]["accessibility"], None)
def at(rect, x=0.5, y=0.5): return (rect[0] + rect[2] * x, rect[1] + rect[3] * y)
SIDES = {"left": (0.06, 0.5), "right": (0.94, 0.5), "top": (0.5, 0.1), "bottom": (0.5, 0.94), "middle": (0.5, 0.5)}
def tab(key): return at(of("tab-")[key], 0.4)
def head(key): r = page()["pane-name-" + key]["bounds"]; return (r[0] + 12, r[1] + r[3] / 2)
def side(key, name): return at(panes()[key], *SIDES[name])
def shade():
    # What stands on the shaded part, with its place.
    return [(n.get("name"), [round(b) for b in n["bounds"]]) for k, n in page().items() if k.startswith("drop")]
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
def shot(name):
    if HAND: subprocess.run(["screencapture", "-x", "-o", "-l" + os.environ["WINDOW"], "%s/%s.png" % (SHOTS, name)])
    else:
        # rune writes no picture over another.
        if os.path.exists("%s/%s.png" % (SHOTS, name)): os.remove("%s/%s.png" % (SHOTS, name))
        rune("snap", "%s/%s.png" % (SHOTS, name))
def say(name, ok, note=""):
    global failed
    failed += not ok
    p = panes()
    print("PASS" if ok else "FAIL", name, note, "| row:", " ".join(names.get(k, k) for k in row()), "| panes:", " ".join("%s%s" % (names.get(k, k), p[k]) for k in p), "| keyboard:", names.get(keyboard()), flush=True)
def over(a, b, p): return p[a][1] + p[a][3] <= p[b][1] and p[a][0] == p[b][0]
def before(a, b, p): return p[a][0] + p[a][2] <= p[b][0]
def show(key): events({"type": "tap", "key": "tab-" + key})


ONE, TWO = os.environ.get("TWO", "shop docs").split()
def bounds(key, all=None): n = (all or page()).get(key); return n and [round(b) for b in n["bounds"]]
def starting(prefix, all=None): return {k[len(prefix):]: bounds(k, all) for k in (all or page()) if k.startswith(prefix)}
def projects(all=None): return {k.split("/")[-1]: v for k, v in starting("project-pane-", all).items()}
def places(all=None): return starting("panel-place-", all)
def shown(all=None): return {i: [k[4:] for k in (all or page()) if k.startswith("tab-") and "selected" in (page()[k].get("states") or []) and inside(bounds(k), r)] for i, r in places(all).items()}
def inside(a, b): return b[0] <= a[0] < b[0] + b[2] and b[1] <= a[1] < b[1] + b[3]
def right(): return [k.split("/")[-1] for k in starting("panel-of-")]
def tap(key): events({"type": "tap", "key": key})
def click(rect): x, y = at(rect, 0.5, 0.7); events({"type": "tap", "x": x, "y": y})
def menu(key, entry): events({"type": "secondary-click", "key": key}); events({"type": "tap", "key": entry})
def tell(name, ok, note=""):
    global failed
    try: ok = ok()
    except KeyError as missing: ok, note = False, "not there: %s %s" % (missing, note)
    failed += not ok
    all = page()
    print("PASS" if ok else "FAIL", name, note, "| projects:", projects(all), "| terminals:", {names.get(k, k): v for k, v in of("pane-", all).items()}, "| right side of:", right(), places(all), "| keyboard:", names.get(keyboard(), keyboard()), flush=True)
def all_of(): a = page(); return [projects(a), of("pane-", a), places(a), right(), keyboard()]
KEY = next(k for k in page() if k.startswith("project-environment:") and k.endswith("/" + ONE))[8:]
def side_of(name): return KEY[:-len(ONE)] + name
SHOP, DOCS = side_of(ONE), side_of(TWO)
def sidebar(p): return at(bounds("project-" + p), 0.4)
def in_row(key):
    # In a narrow project the row shows one tab: it is scrolled by hand to the one that is meant.
    for _ in range(4):
        strip, r = bounds("session-tabs-" + SHOP), of("tab-")[key]
        if strip[0] - 1 <= r[0] and r[0] + r[2] * 0.4 < strip[0] + strip[2]: break
        print("  the row is scrolled to", names[key])
        events({"type": "wheel", "x": strip[0] + strip[2] / 2, "y": strip[1] + 14, "dx": strip[0] - r[0], "dy": 0}); time.sleep(0.5)
    return at(r, 0.3)
def put(key, by, side_): start = in_row(key); return drag(start, side(by, side_))
def show(key): x, y = in_row(key); events({"type": "tap", "x": x, "y": y})
def called(p): return at(bounds("project-name-" + p), 0.5)

if len(sys.argv) > 2 and sys.argv[1] == "again":
    old = json.load(open(sys.argv[2])); names = old["names"]
    now = all_of(); tell("after closing and opening everything stands as before", lambda: now == old["all"], "" if now == old["all"] else str(old["all"])); shot("trial-9-opened-again"); sys.exit(now != old["all"])

if sys.argv[1:] == ["looks"]:
    # The row of the right side at its narrowest, a file and a change in it, and a question with a choice.
    names = {}
    def nodes(node=None):
        node = node or json.loads(rune("tree"))["tree"]["accessibility"]
        yield node
        for child in node.get("children") or []: yield from nodes(child)
    def named(name, role=""): return next(([round(b) for b in n["bounds"]] for n in nodes() if n.get("name") == name and role in n.get("role", "")), None)
    def mouse(point):
        if HAND: no_notes(); subprocess.run([MOUSE, "drag", *(str(v) for v in (point[0] + OX, point[1] + OY) * 2)]); release(point)
        else: events({"type": "tap", "x": point[0], "y": point[1]})
    def pages(): all = page(); return [k for k in all if k.startswith("tab-") and "tab" == all[k].get("role") and ":" not in k]
    def add(name): tap("panel-add-button"); item = named(name, "menu"); item and mouse(at(item)); time.sleep(0.5)
    tap("project-" + SHOP); add("Files"); start = at(bounds("panel-edge")); drag(start, (start[0] + 500, start[1])); old = pages()
    tell("the right side at its narrowest has its tabs", lambda: {"tab-agents", "tab-issues", "tab-files"} <= set(old), str({k: bounds(k) for k in old}))
    def in_strip(key):
        strip, r = bounds("panel-tab-strip"), bounds(key)
        if not (strip[0] - 1 <= r[0] and r[0] + r[2] <= strip[0] + strip[2] + 1):
            events({"type": "wheel", "x": strip[0] + strip[2] / 2, "y": strip[1] + 14, "dx": strip[0] - r[0], "dy": 0}); time.sleep(0.5)
        return at(bounds(key))
    for t in ("tab-agents", "tab-issues", "tab-files"):
        mouse(in_strip(t)); tell("a click in the middle of %s opens it and closes none" % t, lambda: shown()["0"] == [t[4:]] and pages() == old, str(shown()))
        shot("trial-10-narrow-" + t[4:])
    r = named("README.md"); r and mouse(at(r)); time.sleep(1); shot("trial-11-narrow-file")
    add("Changes"); time.sleep(1); shot("trial-11-narrow-changes")
    r = named("README.md"); r and mouse(at(r)); time.sleep(1); shot("trial-11-narrow-change")
    # Two places too narrow for the list and the file side by side: they take turns.
    start = at(bounds("panel-edge")); drag(start, (start[0] - 190, start[1])); in_strip("tab-files"); menu("tab-files", "panel-split-right"); time.sleep(0.5)
    tell("Files has a narrow place of its own", lambda: len(places()) == 2 and all(r[2] < 300 for r in places().values()), str(shown()))
    shot("trial-12-the-list-alone"); r = named("README.md"); r and mouse(at(r)); time.sleep(1); shot("trial-12-the-file-alone")
    tap("attention"); ask = next((k for k in page() if k.startswith("ask-") and "plan" in (page()[k].get("name") or "")), None)
    ask and tap(ask); shot("trial-13-a-choice-in-the-dark")
    tell("the question in Attention has its choice", lambda: any("radio" in n.get("role", "") for n in nodes()))
    print("LOOKS DONE,", failed, "failed"); sys.exit(failed)

tap("project-" + SHOP)
LINE = sorted(of("tab-"), key=lambda k: of("tab-")[k][0])[:3]; names = dict(zip(LINE, ["S1", "S2", "S3"]))
S1, S2, S3 = LINE; show(S1)
tell("one project with its right side", lambda: list(projects()) == [ONE] and right() == [ONE] and len(places()) == 1)
seen = drag(sidebar(DOCS), at(bounds("project-pane-" + SHOP), 0.94, 0.5), drop=False, picture="trial-1-project-over-the-right-side")
tell("a project over the right side of another one shades that half", lambda: len(seen) == 1, str(seen))
release(at(bounds("project-pane-" + SHOP), 0.94, 0.5)); q = projects()
tell("two projects side by side, the new one is in use with its right side", lambda: set(q) == {ONE, TWO} and q[ONE][0] < q[TWO][0] and right() == [TWO])
D1 = sorted(k for k in of("pane-") if k not in LINE)[0]; names[D1] = "D1"
click(panes()[S1]); tell("a click into the other project brings its right side", lambda: right() == [ONE] and keyboard() == S1)
put(S2, S1, "bottom"); p = panes()
tell("a second terminal below the first in one of two projects", lambda: over(S1, S2, p) and D1 in p and right() == [ONE] and keyboard() == S2)
old = all_of(); seen = drag(head(S2), side(D1, "right")); tell("a terminal does not leave its project", lambda: all_of() == old and not seen, str(seen))
drag(at(bounds("tab-issues"), 0.3), at(places()["0"], 0.5, 0.92), picture="trial-2-page-over-the-lower-side"); r = places()
tell("a page of the right side dropped on its lower side has a place of its own", lambda: len(r) == 2 and right() == [ONE], str(shown()))
shot("trial-3-all-three-dark")
click(panes()[D1]); tell("a click into the other project brings its right side, which is not divided", lambda: right() == [TWO] and len(places()) == 1 and keyboard() == D1)
shot("trial-4-the-other-project-in-use")
click(panes()[S1]); tell("and back: divided as it was", lambda: right() == [ONE] and places() == r and keyboard() == S1)
old = all_of(); seen = drag(at(bounds("tab-agents"), 0.3), side(D1, "middle")); tell("a page does not go among the terminals", lambda: all_of() == old and not seen, str(seen))
new = [k for k in r if k != "0"][0]
drag(at(bounds("panel-grip-" + new), 0.7), at(places()["0"], 0.94, 0.5)); r2 = places()
tell("a place is dragged by its empty part to the right of the other", lambda: r2["0"][0] < r2[new][0] and r2["0"][1] == r2[new][1])
drag(at(bounds("panel-grip-" + new), 0.7), at(places()["0"], 0.5, 0.5)); r3 = places()
tell("and into its middle: the two change places", lambda: r3["0"][0] > r3[new][0])
drag(at(bounds("panel-grip-" + new), 0.7), at(places()["0"], 0.5, 0.92)); r4 = places()
tell("and below it", lambda: r4["0"][1] < r4[new][1] and r4["0"][0] == r4[new][0])
seen = drag(called(DOCS), at(projects()[ONE], 0.5, 0.06), picture="trial-5-project-by-its-name"); q = projects()
tell("a project is dragged by its name above the other", lambda: q[TWO][1] < q[ONE][1] and q[TWO][0] == q[ONE][0] and right() == [TWO] and len(seen) == 1, str(seen))
drag(called(DOCS), at(q[ONE], 0.5, 0.5)); q2 = projects()
tell("and into its middle: they change places", lambda: q2[TWO] == q[ONE] and q2[ONE] == q[TWO])
drag(called(DOCS), at(q2[ONE], 0.95, 0.5)); q3 = projects(); tell("and to the right again", lambda: q3[ONE][0] < q3[TWO][0])
gap = q3[ONE][0] + q3[ONE][2] + 3; drag((gap, 300), (gap - 60, 300)); q4 = projects()
tell("the line between two projects is dragged", lambda: q4[ONE][2] < q3[ONE][2] - 45 and q4[TWO][2] > q3[TWO][2] + 45)
tap("project-zoom-" + DOCS); tell("a project is maximized", lambda: list(projects()) == [TWO]); tap("project-zoom-" + DOCS); tell("and restored", lambda: projects() == q4)
drag((gap - 60, 300), (gap, 300)); click(panes()[S1]); tap("pane-own-" + S2); p = panes()
tell("a terminal has its own tab again, in the project it is in", lambda: S2 in p and S1 not in p and S2 in of("tab-") and right() == [ONE])
show(S1); seen = put(S2, S1, "top"); p = panes(); tell("and stands above the other after a drag", lambda: over(S2, S1, p) and len(seen) == 1, str(seen))
seen = drag(head(S2), side(S1, "top")); tell("a terminal over the near side of the one below: that half is shaded, and it stays above", lambda: panes() == p and len(seen) == 1, str(seen))
put(S3, S1, "right"); p = panes(); tell("three terminals of one project beside another project", lambda: before(S1, S3, p) and over(S2, S1, p) and D1 in p)
shot("trial-6-five-terminals-and-two-places")
menu("tab-agents", "panel-split-right"); r5 = places(); tell("Open to the right in the menu of a page", lambda: len(r5) == 3, str(shown()))
a, b = r5[new], r5["0"]; mid = b[1] + b[3] + 3; drag((b[0] + 60, mid), (b[0] + 60, mid - 80)); r6 = places()
tell("the line between two places is dragged", lambda: r6["0"][3] < b[3] - 60)

events({"type": "key", "name": "Escape"})
json.dump({"all": all_of(), "names": names}, open(os.environ.get("LEFT", "/tmp/trial.json"), "w")); shot("trial-8-the-end")
print("WALK DONE,", failed, "failed")
