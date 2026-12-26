# Walks through Issues as a person: narrow and wide, light and dark. It clicks and types through rune, looks at the page and
# asks vibest whether what it did has happened.
import json, os, re, signal, socket, subprocess, time, traceback
from PIL import Image
REPO, SOCK, WORK = os.getcwd(), "/tmp/issues.sock", "/tmp/dg/issues/work"
SHOTS, failed, client = WORK + "/shots", 0, None
os.makedirs(SHOTS, exist_ok=True)
NUMBERS = json.load(open("/tmp/issues-numbers.json"))
def number(words): return next(n for t, n in NUMBERS.items() if t.startswith(words))
def rune(command, *rest):
    ran = subprocess.run(["rune", "inspect", command, "--socket", SOCK, "--compact", *rest], capture_output=True, text=True)
    if ran.returncode: print("FAIL rune", command, *rest, ran.stderr[:300], flush=True)
    return ran.stdout
def events(*all, wait=0.9): rune("input", json.dumps(all)); time.sleep(wait)
def slot(*args):
    return subprocess.run(["bun", "acceptance/src/main.ts", "exec", "issues", "repos/market", *args], capture_output=True, text=True).stdout
def got(n): return json.loads(slot("vibest", "issue", "get", str(n)))
def issue(n): return got(n)["issue"]
def nodes():
    found = []
    def walk(node):
        found.append(node)
        for child in node.get("children") or []: walk(child)
    walk(json.loads(rune("tree"))["tree"]["accessibility"]); return found
def page():
    found = {}
    for node in nodes():
        if node.get("key"): found.setdefault(node["key"], node)
    return found
def words(): return rune("tree")
def box(key, all=None): n = (all or page()).get(key); return n and [round(b) for b in n["bounds"]]
def keys(prefix, all=None): return [k for k in (all or page()) if k.startswith(prefix)]
def tap(key, wait=0.9):
    if key not in page(): return say("there is " + key, False)
    events({"type": "tap", "key": key}, wait=wait)
def say(what, ok, note=""):
    global failed
    failed += not ok; print("PASS" if ok else "FAIL", what, note, flush=True); return ok
def shot(name, crop=None):
    # The hand goes where nothing is, so that no hint covers the picture.
    if re.match(r"\d|tabs-[^h]|narrowest", name): events({"type": "move", "x": 150, "y": 600})
    path = SHOTS + "/" + name + ".png"
    if os.path.exists(path): os.remove(path)
    rune("snap", path)
    b = crop and box(crop)
    if b:
        image = Image.open(path); m = 8
        image.crop([max(0, (b[0] - m) * 2), max(0, (b[1] - m) * 2), min(image.width, (b[0] + b[2] + m) * 2), min(image.height, (b[1] + b[3] + m) * 2)]).save(path)
def record(command, name=None):
    # A film of the client's window, where there is a program that makes one.
    if not os.environ.get("RECORD"): return
    with socket.socket(socket.AF_UNIX) as s:
        s.settimeout(60); s.connect(SOCK)
        params = {"path": SHOTS + "/" + name + ".mp4", "fps": 8, "maxDuration": 300} if name else {}
        s.sendall((json.dumps(dict(jsonrpc="2.0", id=1, method=command, params=params)) + "\n").encode())
        said = json.loads(s.makefile().readline())
        if "error" in said: print("film", command, str(said)[:300], flush=True)
films, now_playing = 0, "start"
def film():
    # Rune ends a film after five minutes, so each part of the walk has its own.
    global films
    films += 1; record("record.start", "film-%02d-%s" % (films, now_playing))
def close():
    global client
    if client: record("record.stop")
    if client: os.killpg(client.pid, signal.SIGTERM); client.wait(); client = None
    time.sleep(1)
def start(program, theme, size, panel):
    global client
    close()
    if os.path.exists(SOCK): os.remove(SOCK)
    folder = WORK + "/vibest/desktop"; os.makedirs(folder, exist_ok=True)
    json.dump({"colorMode": theme}, open(folder + "/settings.json", "w"))
    if os.path.exists(folder + "/state.json"): os.remove(folder + "/state.json")
    client = subprocess.Popen(["bun", "acceptance/src/main.ts", "exec", "issues", ".", program, "--realtime", "--inspect-socket", SOCK, "--size", size, "--scale", "2"], stdout=open("/tmp/issues-client.log", "a"), stderr=subprocess.STDOUT, start_new_session=True)
    for _ in range(100):
        if os.path.exists(SOCK) and subprocess.run(["rune", "inspect", "wait", "--socket", SOCK, "--idle", "--timeout", "10", "--compact"], capture_output=True).returncode == 0: break
        time.sleep(0.2)
    time.sleep(2)
    film()
    tap(next(k for k in page() if k.startswith("project-") and k.endswith("/market") and not k.startswith(("project-pane", "project-env"))))
    if panel == "full": tap("tab-issues"); tap("panel-full")
    else:
        tap("tab-issues")
        for _ in range(3):
            b = box("panel"); events({"type": "drag", "key": "panel-edge", "dx": b[2] - panel, "dy": 0})
    time.sleep(3)
    print("panel", box("panel"), theme, size, flush=True)
def group_order(status):
    # The numbers of the cards that stand in a group, from above to below.
    all = page(); room = box("issues-cards-" + status, all) or box("issues-group-" + status, all)
    cards = [(box(k, all)[1], all[k].get("name") or "") for k in keys("issue-iss_", all) if inside(box(k, all), room)]
    return [int(m.group(1)) for _, name in sorted(cards) if (m := re.search(r"I-(\d+)", name))]
def inside(a, b): return b and b[0] <= a[0] < b[0] + b[2] and b[1] <= a[1] < b[1] + b[3]
def card(n): return next(k for k, v in page().items() if k.startswith("issue-iss_") and re.search(r"I-%d\b" % n, v.get("name") or ""))
def wheel(key, dy): b = box(key); events({"type": "wheel", "x": b[0] + b[2] / 2, "y": b[1] + b[3] * 0.6, "dy": dy})
def returns(scroller, room):
    # Opens a card of a list that is scrolled, goes back, and looks whether the card is where it was.
    top = min(box(k)[1] for k in keys("issue-iss_") if box(k)[0] >= box(scroller)[0] and box(k)[0] < box(scroller)[0] + box(scroller)[2])
    wheel(scroller, -260); all = page(); space = box(scroller, all)
    cards = sorted((box(k, all)[1], k) for k in keys("issue-iss_", all) if inside(box(k, all), space))
    y, opened = next((y, k) for y, k in cards if y > space[1] + 40)
    moved = min(box(k, all)[1] for k in keys("issue-iss_", all) if box(k, all)[0] >= space[0] and box(k, all)[0] < space[0] + space[2]) != top
    before = box(opened, all); shot("kept-" + room + "-before", "panel"); tap(opened, 2); there = "issue-back" in page(); tap("issue-back", 2)
    say("back to the same place of " + room, moved and there and box(opened) == before, (before, box(opened), moved)); shot("kept-" + room + "-after", "panel")
def selected(key): return "selected" in (page().get(key, {}).get("states") or [])
def tab_row():
    # The row of tabs of the right side, and those of its tabs that show.
    all = json.loads(rune("tree"))["tree"]["elements"]
    row = next(e["rect"] for e in all if e.get("key") == "panel-tab-strip")
    shown = [e for e in all if e.get("role") == "tab" and (e.get("key") or "tab-session:")[:12] != "tab-session:" and abs(e["rect"][1] - row[1]) < 6 and e["opacity"] == 1 and e["layerOpacity"] == 1]
    return row, {e["key"]: e["rect"] for e in shown if e["rect"][0] + e["rect"][2] > row[0] + 4 and e["rect"][0] < row[0] + row[2] - 4}
def open_tabs():
    # Those of files, pull requests and issues, also the ones that do not show.
    return [e["key"] for e in json.loads(rune("tree"))["tree"]["elements"] if e.get("role") == "tab" and (e.get("key") or "").startswith("tab-file-")]
def whole():
    row, shown = tab_row()
    return bool(shown) and all(r[0] >= row[0] - 1 and r[0] + r[2] <= row[0] + row[2] + 1 for r in shown.values())
def to_tab(key, wait=0.9, picture=None):
    # As a person does: a tab that does not show is chosen from the list beside the row.
    if key in tab_row()[1]: tap(key, wait); return "row"
    for button in ["panel-tabs-before", "panel-tabs-after"]:
        if button not in page(): continue
        tap(button)
        if "listed-" + key in page():
            if picture: shot(picture, "panel")
            tap("listed-" + key, wait); return "list"
        events({"type": "key", "name": "Escape"})
    say("there is the tab " + key, False)
def in_reach():
    # The buttons above the page of an issue stand in the place that has it.
    all = page(); back = box("issue-back", all); places = [box(k, all) for k in keys("panel-place-", all)] or [box("panel", all)]
    room = next(r for r in places if inside(back, r)); buttons = {k: box(k, all) for k in ["issue-page-status", "issue-page-start", "issue-page-rename"]}
    return all_true(b and b[0] >= room[0] and b[0] + b[2] <= room[0] + room[2] for b in buttons.values()), room, buttons
all_true = all
def tidy(field):
    events({"type": "key", "name": "a", "cmd": True}, {"t": 0.1, "type": "key", "name": "Backspace"})

NEW, OLD = os.environ.get("PROGRAM", "/tmp/vibest-desktop-new"), "/tmp/vibest-desktop-old"
CART, PARTS, PHONE, REFUND = number("The cart"), number("Which parts"), number("Pair a phone"), number("Refunds")
own = iss = items = to = None
def before():
    global own, iss, items, to
    if os.path.exists(OLD):
        start(OLD, "light", "1400x790", 610); shot("1-before-610-light", "panel")
def narrow():
    global own, iss, items, to
    start(NEW, "light", "1400x790", 610)
    shot("2-list-610-light", "panel")
    json.dump(json.loads(rune("tree")), open("walk-out/tree-list.json", "w"))
    now = page()
    say("610 points: a list, no board", "issues-list" in now and "issues-board" not in now)
    say("no card names an archived or stopped agent", not any(t in words() for t in ["Study five carts", "Design the cart page", "Review the cart page"]))
    row = json.dumps(now[card(CART)]); seen = words()
    say("a row has its working agent, the count of files and the pull request", all('"%s"' % t in seen for t in ["3 files", "1 link"]) and all(t in row for t in ["Write the cart page", "#31 Open"]), now[card(CART)].get("name"))
    say("the issue whose agent failed is the first in progress", group_order("in_progress")[:1] == [PARTS], group_order("in_progress"))
    events({"type": "move", "key": card(CART)}); shot("list-hover", "panel")
    returns("issues-list", "the list"); wheel("issues-list", 20000)
    wheel("issues-list", -500); shot("list-scrolled", "panel"); wheel("issues-list", -9000); shot("list-end", "panel")
    done = page().get("issues-done")
    say("Done stands closed at the end of the list", bool(done) and "expanded" not in (done.get("states") or []), done and done.get("states"))
    if done:
        tap("issues-done"); wheel("issues-list", -9000); shot("list-done-open", "panel")
        say("Done opens twenty at a time", "issues-more-done" in page()); tap("issues-more-done"); say("the rest of Done is shown", "issues-more-done" not in page()); tap("issues-done")
    wheel("issues-list", 20000)
def search():
    global own, iss, items, to
    tap("issues-search"); events({"type": "type", "text": "refund"}); time.sleep(1); shot("search-word", "panel")
    found = keys("issue-iss_"); say("a word finds the issue by its title and others by their file", card(REFUND) in found and len(found) >= 2, len(found))
    tidy("issues-search"); events({"type": "type", "text": "I-%d" % CART}); time.sleep(1); shot("search-number", "panel")
    say("a number finds its issue", keys("issue-iss_") == [card(CART)])
    tidy("issues-search"); events({"type": "type", "text": str(PHONE)}); time.sleep(1)
    say("a bare number finds it too", card(PHONE) in keys("issue-iss_"))
    tidy("issues-search"); events({"type": "type", "text": "Review the cart"}); time.sleep(1); shot("search-stopped-agent", "panel")
    say("the name of a stopped agent finds its issue", keys("issue-iss_") == [card(CART)])
    for words_ in ["Include discounts", "Study five carts"]:
        tidy("issues-search"); events({"type": "type", "text": words_}); time.sleep(1)
        say("no card for " + words_ + ", before and after its issue was open", keys("issue-iss_") == [])
    tidy("issues-search"); events({"type": "key", "name": "Escape"}); time.sleep(0.5)
    say("without words all issues are back", len(keys("issue-iss_")) > 5)
def issue_page():
    global own, iss, items, to
    tap(card(CART), 2); shot("6-issue-page-610-light", "panel")
    json.dump(json.loads(rune("tree")), open("walk-out/tree-page.json", "w"))
    own = next((k for k in keys("tab-file-:iss_") if not k.endswith("-close")), None)
    say("a click opens the issue in a tab of its own", own is not None and selected(own), own and page()[own].get("name"))
    say("the page has the working agent, three files, a pull request and a link", len(keys("page-agent-")) >= 1 and len(keys("page-file-")) == 3 and len(keys("page-pull-")) == 1 and len(keys("page-link-")) == 1, keys("page-"))
    tap("issue-ended"); shot("page-ended-open", "panel")
    say("the agents that ended are there too", all(t in words() for t in ["Study five carts", "Design the cart page", "Review the cart page"]))
    stopped = next((k for k in keys("page-agent-") if "Review the cart page" in json.dumps(page()[k])), None)
    if say("a stopped agent can be opened from the page", stopped is not None and page()[stopped].get("focusable", True)):
        tap(stopped, 3); shot("page-stopped-agent")
        tab = next((k for k in keys("tab-session:") if k.endswith(stopped[len("page-agent-"):])), None)
        say("a click opens its conversation in the middle", tab is not None and selected(tab), tab and page()[tab].get("name"))
        to_tab(own)
    tap("page-file-cart-design.md", 2); shot("page-file", "panel")
    say("a file opens from the page", "The total stays in sight" in words())
    to_tab(own); say("the tab of the issue is still there", selected(own))
    tap(keys("page-pull-")[0], 3); shot("page-pull", "panel")
    say("the pull request opens from the page", "#31" in words() and "Include discounts" in words())
    to_tab(own)
    agent = keys("page-agent-")[0]; tap(agent, 3); shot("page-agent")
    say("the agent opens from the page in the middle", bool(keys("tab-session:")) , keys("tab-session:"))
    to_tab(own)
    for other in [k for k in keys("tab-file-") if k.endswith("-close") and k != own + "-close"]:
        if other[:-6] in tab_row()[1]: events({"type": "move", "key": other[:-6]})
        else: to_tab(other[:-6])
        tap(other)
    if not selected(own): to_tab(own)
    tap(own + "-close"); say("the tab closes and Issues is shown", own not in page() and "issues-list" in page(), [k for k in keys("tab-") if selected(k)]); shot("page-closed", "panel")
def status():
    global own, iss, items, to
    to_tab("tab-issues"); iss = card(REFUND)[len("issue-"):]
    tap("issue-status-button-" + iss); shot("status-menu", "panel")
    items = {k: v.get("name") for k, v in page().items() if k.startswith("issue-status-" + iss)}
    print("menu:", items, flush=True)
    to = next((k for k, n in items.items() if (n or "").startswith("In review")), None)
    if say("the status menu has In review", to is not None):
        tap(to, 2); say("the issue is in review, for vibest too", issue(REFUND)["status"] == "in_review" and REFUND in group_order("in_review"), group_order("in_review")); shot("status-moved", "panel")
    tap(card(REFUND), 2); tap("issue-page-status"); shot("page-status-menu", "panel")
    items = {k: v.get("name") for k, v in page().items() if k.startswith("issue-page-status-" + iss)}
    to = next((k for k, n in items.items() if (n or "").startswith("In progress")), None)
    if say("the page has the same menu", to is not None): tap(to, 2); say("the page moves it back", issue(REFUND)["status"] == "in_progress")
    tap("issue-page-rename"); events({"type": "type", "text": "Refunds: the customer sees every step"}); events({"type": "key", "name": "Enter"}, wait=2)
    say("the page changes the title", issue(REFUND)["title"].endswith("every step"), issue(REFUND)["title"]); shot("page-renamed", "panel")
    had = {s["sessionId"] for s in got(REFUND)["sessions"]}
    tap("issue-page-start", 2); shot("page-start-agent"); print("start page:", {k: v.get("name") for k, v in page().items() if k.startswith("start-")}, flush=True)
    say("the page starts an agent with the task written down", "Work on I-%d" % REFUND in words())
    tap("start-send", 2); began = []
    for _ in range(60):
        began = [s for s in got(REFUND)["sessions"] if s["sessionId"] not in had]
        if began: break
        time.sleep(1)
    say("the agent that starts belongs to the issue, for vibest too", len(began) == 1, began)
    time.sleep(8); shot("page-agent-started")
    say("its conversation is in the middle", bool(began) and any(selected(k) and began[0]["sessionId"] in k for k in keys("tab-session:")), keys("tab-session:"))
    say("and the page of the issue lists it", bool(began) and any(began[0]["sessionId"] in k for k in keys("page-agent-")), keys("page-agent-"))
    tap("issue-back"); say("back goes to the list", "issues-list" in page())
    events({"type": "secondary-click", "key": card(REFUND)}); shot("card-menu", "panel"); events({"type": "key", "name": "Escape"})
    tap("issues-new"); events({"type": "type", "text": "Open on Sundays"}); shot("new-issue"); events({"type": "key", "name": "Enter"}, wait=3)
    say("a new issue opens its page", "Open on Sundays" in words() and any(selected(k) for k in keys("tab-file-:iss_")), [page()[k].get("name") for k in keys("tab-file-:iss_") if not k.endswith("-close")]); shot("new-issue-page", "panel")
def dark():
    global own, iss, items, to
    start(NEW, "dark", "1400x760", 380); shot("3-list-380-dark", "panel")
    say("380 points: a list", "issues-list" in page())
    tap(card(CART), 2); shot("page-380-dark", "panel")
    start(NEW, "dark", "1400x790", 610); shot("2-list-610-dark", "panel"); tap(card(CART), 2); shot("6-issue-page-610-dark", "panel")
    start(NEW, "light", "1400x760", 380); shot("3-list-380-light", "panel")
def wide():
    global own, iss, items, to
    for name, theme in [("4-board-1100-light", "light"), ("5-board-1100-dark", "dark")]:
        start(NEW, theme, "1380x800", "full"); shot(name, "panel")
        now = page(); room = box("issues-board", now); columns = [box(k, now) for k in keys("issues-open-", now)]
        say("1100 points: only whole columns", len(columns) == 4 and max(c[0] + c[2] for c in columns) <= room[0] + room[2] + 1, columns)
        say("Done and Canceled are counters", "issues-column-done" in now and "issues-column-canceled" in now, [now[k].get("name") for k in keys("issues-column-", now)])
        say("the failed one is first in its column", group_order("in_progress")[:1] == [PARTS], group_order("in_progress"))
    wheel("issues-cards-todo", -400); shot("board-scrolled", "panel")
    tap("issues-column-done"); shot("board-done-open", "panel"); say("a counter opens its column", "issues-open-done" in page() and "issues-more-done" in page())
    tap("issues-view"); shot("board-as-list", "panel"); say("the button shows the list", "issues-list" in page()); tap("issues-view")
    say("and the board again", "issues-board" in page())
    tap("issues-column-in_review"); say("a counter brings a column back", CART in group_order("in_review"), group_order("in_review"))
    tap(card(CART), 2); shot("page-1100-dark", "panel")
def widths():
    global own, iss, items, to
    start(NEW, "light", "1400x790", 760); shot("board-760-light", "panel"); say("760 points: three whole columns", len(keys("issues-open-")) == 3, [box(k) for k in keys("issues-open-")])
    start(NEW, "light", "1400x480", 760); returns("issues-cards-todo", "a column")
    start(NEW, "light", "1400x790", 740); shot("list-740-light", "panel"); say("740 points: a list", "issues-list" in page())
def tabs():
    # More issues in tabs of their own than the row has room for.
    start(NEW, "light", "1400x790", 440); opened = []
    for n in [CART, PARTS, PHONE, REFUND]:
        if opened: tap("issue-back")
        tap(card(n), 2); opened.append(next(k for k in keys("tab-file-:iss_") if not k.endswith("-close") and selected(k)))
        events({"type": "double-click", "key": opened[-1]})
    say("a double click keeps each issue in a tab of its own", len(set(opened)) == 4 and set(opened) <= set(open_tabs()), open_tabs())
    row, shown = tab_row(); shot("tabs-more-than-fit", "panel")
    say("more tabs than fit: whole ones show, the chosen one among them", whole() and opened[-1] in shown and len(shown) < 7, (row, shown))
    say("the first issue is not among them", opened[0] not in shown and "panel-tabs-before" in page())
    how = to_tab(opened[0], 2, "tabs-listed")
    say("it is chosen from the list, and its page and its whole tab show", how == "list" and selected(opened[0]) and whole() and opened[0] in tab_row()[1] and "Write the cart page" in words(), tab_row()); shot("tabs-chosen-from-the-list", "panel")
    events({"type": "wheel", "x": row[0] + row[2] / 2, "y": row[1] + 14, "dx": -160, "dy": 0}, wait=1.5); shot("tabs-scrolled", "panel")
    say("scrolled by hand the row shows whole tabs too", whole(), tab_row())
    other = next(k for k in tab_row()[1] if k in opened[1:])
    events({"type": "move", "key": other}); shot("tabs-hover", "panel"); tap(other + "-close")
    say("the button over another tab closes that one alone", other not in open_tabs() and opened[0] in open_tabs() and "Write the cart page" in words() and whole(), other)
    to_tab("tab-issues"); say("back to the list by its tab", "issues-list" in page())
def narrowest():
    # An issue in the narrowest right side, and in the half of one.
    start(NEW, "light", "1400x790", 300); tap(card(PARTS), 2); shot("narrowest-issue", "panel")
    own = next(k for k in keys("tab-file-:iss_") if not k.endswith("-close") and selected(k))
    say("the narrowest right side has the page of an issue", in_reach()[0] and whole(), in_reach())
    events({"type": "secondary-click", "key": own}); tap("panel-split-right", 2); shot("narrowest-split", "panel")
    places = keys("panel-place-"); print("places:", {k: box(k) for k in places}, flush=True)
    say("in half of it the buttons of the page are in reach", len(places) == 2 and in_reach()[0], in_reach())
    tap("issue-back", 2); shot("narrowest-split-list", "panel")
    say("the way back shows the list beside the page", "issues-list" in page() and "issue-back" in page())
    tap(card(CART), 2); shot("narrowest-split-another", "panel")
    say("a click in the narrow list opens the next issue", any(selected(k) and str(CART) in (page()[k].get("name") or "") for k in keys("tab-file-:iss_") if not k.endswith("-close")), {k: page()[k].get("name") for k in keys("tab-file-:iss_") if not k.endswith("-close")})
    say("and its buttons are in reach", in_reach()[0], in_reach())
    tap("issue-page-start", 2); shot("narrowest-start"); say("the start button there opens the start page with the task", "Work on I-%d" % CART in words())
for part in [before, narrow, search, issue_page, search, status, dark, wide, widths, tabs, narrowest]:
    print("==", part.__name__, flush=True)
    now_playing = part.__name__
    if client: record("record.stop"); film()
    try: part()
    except Exception:
        failed += 1; print("FAIL", part.__name__, "broke off", traceback.format_exc(), flush=True)
        try: shot("broke-off-" + part.__name__)
        except Exception: pass
close()
print("WALK DONE", failed, "failed", flush=True)
