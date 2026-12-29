import json
import os
import signal
import subprocess
import sys
import time
import traceback

OUT = os.environ["OUT"]
WALK = os.environ["WALK"]
MAC = sys.platform == "darwin"
PT = ["/tmp/walk/pt"] if MAC else ["/usr/bin/python3", f"{WALK}/pt.py"]
AX = ["/tmp/walk/ax"] if MAC else ["/usr/bin/python3", f"{WALK}/ax.py"]
win = {}
wrong = []


def expired(_signum, _frame):
    raise SystemExit("the walk took over 10 minutes")


signal.signal(signal.SIGALRM, expired)
signal.alarm(600)


def sh(*args, wait=60):
    done = subprocess.run(
        [str(a) for a in args],
        capture_output=True,
        text=True,
        timeout=wait,
        stdin=subprocess.DEVNULL,
    )
    return (done.stdout + done.stderr).strip()


def pt(*args):
    return sh(*PT, *args)


def check(what, good, detail=""):
    mark = "   ok  " if good else "  FAIL "
    print(f"{mark} {what}" + (f" ({detail})" if detail else ""), flush=True)
    if not good:
        wrong.append(f"{what}: {detail}" if detail else what)


def refresh_win():
    raw = pt("win")
    if not raw:
        return False
    parts = raw.split()
    win["id"], win["x"], win["y"], win["w"], win["h"], win["pid"] = (
        parts[0],
        int(parts[1]),
        int(parts[2]),
        int(parts[3]),
        int(parts[4]),
        parts[5],
    )
    return True


def shot(name):
    out = f"{OUT}/{name}.png"
    if MAC:
        sh("screencapture", "-x", "-R", f"{win['x']},{win['y']},{win['w']},{win['h']}", out)
    else:
        sh("import", "-window", "root", "-crop", f"{win['w']}x{win['h']}+{win['x']}+{win['y']}", "+repage", out)
    print(f"  shot  {name}.png", flush=True)


def ax_list():
    raw = sh(*AX, win["pid"]) if MAC else sh(*AX, win["pid"], win["x"], win["y"])
    out = []
    for line in raw.splitlines():
        if not line.strip():
            continue
        try:
            out.append(json.loads(line))
        except Exception:
            pass
    return out


def find_el(pred, wait=12):
    end = time.time() + wait
    while time.time() < end:
        for row in ax_list():
            if pred(row):
                return row
        time.sleep(0.3)
    return None


def maybe_el(pred, wait=2.5):
    return find_el(pred, wait=wait)


def center(row):
    return (row["x"] + row["w"] / 2, row["y"] + row["h"] / 2)


def click(row, pause=0.6):
    cx, cy = center(row)
    pt("path", f"{cx},{cy},100,80", "down", "up")
    time.sleep(pause)


def rclick_xy(cx, cy, pause=0.7):
    pt("path", f"{cx},{cy},100,80", "rdown", "rup")
    time.sleep(pause)


def rclick(row, pause=0.7):
    cx, cy = center(row)
    rclick_xy(cx, cy, pause=pause)


def esc(pause=0.4):
    pt("key", "53")
    time.sleep(pause)


def menu_labels():
    rows = ax_list()
    items = [r for r in rows if r.get("role") in ("AXMenuItem", "menu item", "menu_item")]
    items.sort(key=lambda r: r["y"])
    return [r["name"] for r in items]


def wait_menu(wait=4.0):
    end = time.time() + wait
    while time.time() < end:
        labels = menu_labels()
        if labels:
            return labels
        time.sleep(0.25)
    return []


def run_walk():
    subprocess.Popen(["herdr-app"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for _ in range(40):
        if refresh_win():
            break
        time.sleep(0.5)
    check("herdr-app window opened", bool(win))
    if not MAC:
        pt("place", win["id"], "1440", "820")
        time.sleep(0.8)
        refresh_win()

    # Wait for sidebar projects to appear
    shop = find_el(lambda r: "Project shop" in r["name"] or r["name"] == "shop", wait=20)
    check("shop project appeared in sidebar", shop is not None, str(shop))
    notebook = find_el(lambda r: "Project notebook" in r["name"] or r["name"] == "notebook", wait=12)
    check("notebook one-line project appeared in sidebar", notebook is not None, str(notebook))

    print("\n== STEP 1: Sidebar settings button inset (#2017) ==", flush=True)
    settings_btn = find_el(lambda r: r["name"] == "Settings", wait=10)
    check("Settings button found", settings_btn is not None, str(settings_btn))
    if settings_btn is not None:
        left_inset = settings_btn["x"] - win["x"]
        bottom_inset = (win["y"] + win["h"]) - (settings_btn["y"] + settings_btn["h"])
        check(
            "Settings button has equal left and bottom inset (~12px)",
            abs(left_inset - bottom_inset) <= 2 and 10 <= bottom_inset <= 14,
            f"left={left_inset} bottom={bottom_inset} rect={settings_btn}",
        )
    shot("01-sidebar-footer")

    print("\n== STEP 2: Project menu (multi-session project) ==", flush=True)
    rclick(shop)
    labels = wait_menu()
    print("  project menu:", labels, flush=True)
    check(
        "Project menu has Start with a task… and Archive project, without old items",
        any("Start with a task" in l for l in labels)
        and any("Archive project" in l for l in labels)
        and not any("Open a space" in l or "Copy path" in l or "Close extra" in l for l in labels)
        and (not MAC or any("Open in Finder" in l for l in labels)),
        str(labels),
    )
    shot("02-menu-project")
    esc()

    print("\n== STEP 3: One-line project menu ==", flush=True)
    rclick(notebook)
    labels = wait_menu()
    print("  one-line project menu:", labels, flush=True)
    check(
        "One-line project menu omits Start with a task… and combines session + project actions",
        not any("Start with a task" in l for l in labels)
        and any("Pin" in l for l in labels)
        and any("Hand off" in l for l in labels)
        and any("Stop session" in l for l in labels)
        and any("Copy session ID" in l for l in labels)
        and any("Archive session" in l for l in labels)
        and any("Archive project" in l for l in labels),
        str(labels),
    )
    shot("03-menu-one-line-project")
    esc()

    print("\n== STEP 4: Sidebar session row menu ==", flush=True)
    lead_row = find_el(lambda r: "Lead agent" in r["name"] and r["x"] < win["x"] + 270, wait=10)
    check("Lead agent sidebar row found", lead_row is not None)
    if lead_row is not None:
        click(lead_row, pause=0.8)
        rclick(lead_row)
        labels = wait_menu()
        print("  session row menu:", labels, flush=True)
        check(
            "Session row menu has Pin, Hand off…, Stop session, Copy session ID, Archive",
            any("Pin" in l for l in labels)
            and any("Hand off" in l for l in labels)
            and any("Stop session" in l for l in labels)
            and any("Copy session ID" in l for l in labels)
            and any("Archive" in l for l in labels)
            and not any("Close tab" in l for l in labels),
            str(labels),
        )
        shot("04-menu-session-row")
        esc()

    print("\n== STEP 5: Sidebar terminal row menu ==", flush=True)
    term_row = find_el(
        lambda r: r["x"] < win["x"] + 270
        and r["y"] > shop["y"]
        and any(k in r["name"].lower() for k in ("sh", "zsh", "bash", "terminal"))
        and "Lead" not in r["name"]
        and "Review" not in r["name"]
        and "Project" not in r["name"],
        wait=10,
    )
    check("Terminal sidebar row found", term_row is not None, str(term_row))
    if term_row is not None:
        rclick(term_row)
        labels = wait_menu()
        print("  terminal row menu:", labels, flush=True)
        check(
            "Terminal row menu has Rename…, Pin, Close terminal (no 'tab' wording)",
            any("Rename" in l and "tab" not in l.lower() for l in labels)
            and any("Pin" in l for l in labels)
            and any("Close terminal" in l for l in labels)
            and not any("Close tab" in l for l in labels),
            str(labels),
        )
        shot("05-menu-terminal-row")
        esc()

    print("\n== STEP 6: Agent card menu ==", flush=True)
    if lead_row is not None:
        click(lead_row, pause=0.8)
    agents_tab = find_el(lambda r: r["name"].startswith("Agents") and r["x"] > win["x"] + 400, wait=10)
    check("Agents panel tab found", agents_tab is not None, str(agents_tab))
    if agents_tab is not None:
        click(agents_tab, pause=1.0)
    helper_card = find_el(lambda r: "Helper worker" in r["name"] and r["x"] > win["x"] + 400, wait=12)
    check("Helper worker agent card found", helper_card is not None, str(helper_card))
    if helper_card is not None:
        rclick(helper_card)
        labels = wait_menu()
        print("  agent card menu:", labels, flush=True)
        check(
            "Agent card menu has Look into it, Open, Changes, Pin, Hand off…, Stop session, Copy session ID, Archive",
            any("Look into it" in l for l in labels)
            and any(l.startswith("Open") for l in labels)
            and any("Changes" in l for l in labels)
            and any("Pin" in l for l in labels)
            and any("Hand off" in l for l in labels)
            and any("Stop session" in l for l in labels)
            and any("Copy session ID" in l for l in labels)
            and any("Archive" in l for l in labels),
            str(labels),
        )
        shot("06-menu-agent-card")
        esc()

    print("\n== STEP 7: Terminal pane right-click menu ==", flush=True)
    # Right-click inside the middle terminal pane (x around sidebar + 180, y around top + 200)
    rclick_xy(win["x"] + 430, win["y"] + 220, pause=0.8)
    labels = wait_menu()
    print("  terminal pane menu:", labels, flush=True)
    check(
        "Terminal pane menu has Copy, Paste, Select All without Send right-clicks or Close tab",
        any(l.startswith("Copy") for l in labels)
        and any(l.startswith("Paste") for l in labels)
        and any(l.startswith("Select All") for l in labels)
        and not any("Send right-clicks" in l or "Close tab" in l for l in labels),
        str(labels),
    )
    shot("07-menu-terminal-pane")
    esc()


try:
    run_walk()
except Exception as error:
    traceback.print_exc()
    wrong.append(f"{type(error).__name__}: {str(error)[:400]}")
    try:
        shot("error")
    except Exception:
        pass

print("\n== SUMMARY ==", flush=True)
print("wrong:", "; ".join(wrong) or "nothing", flush=True)
raise SystemExit(1 if wrong else 0)
