import json
import os
import signal
import subprocess
import sys
import time
import traceback

OUT = os.environ["OUT"]
WALK = os.environ["WALK"]
PT = ["/usr/bin/python3", f"{WALK}/pt.py"]
AX = ["/usr/bin/python3", f"{WALK}/ax.py"]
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


def go(x, y, glide=50, hold=110):
    pt("path", f"{x},{y},{glide},{hold}")


def shot(name):
    go(win["x"] + 20, win["y"] + win["h"] - 50, 50, 110)
    out = f"{OUT}/{name}.png"
    sh("import", "-window", "root", "-crop", f"{win['w']}x{win['h']}+{win['x']}+{win['y']}", "+repage", out)
    print(f"  shot  {name}.png", flush=True)


def ax_list():
    raw = sh(*AX, win["pid"], win["x"], win["y"])
    out = []
    for line in raw.splitlines():
        if not line.strip():
            continue
        try:
            r = json.loads(line)
            if r["y"] >= win["y"] - 1 and r["w"] > 0 and r["h"] > 0:
                out.append(r)
        except Exception:
            pass
    return out


def dump_ax(tag):
    rows = ax_list()
    print(
        f"  [ax {tag}]:",
        [(r["role"], r["name"], r["x"] - win["x"], r["y"] - win["y"]) for r in rows[:50]],
        flush=True,
    )


def panel_spots():
    w = win["w"]
    h = win["h"]
    return [
        (w - 380, 120),
        (w - 380, 220),
        (w - 380, 320),
        (w - 380, h - 220),
        (w - 380, h - 120),
        (w - 380, h - 48),
        (w - 160, h - 48),
        (w - 160, 58),
    ]


def hub_spots():
    w = win["w"]
    h = win["h"]
    mid = 260 + (w - 260) // 2
    return [
        (mid, 120),
        (mid, 210),
        (mid, h - 220),
        (mid, h - 120),
        (mid, h - 48),
        (mid + 160, h - 48),
        (320, 58),
    ]


def find_el(pred, wait=12, spots=None):
    end = time.time() + wait
    idx = 0
    while time.time() < end:
        if spots:
            sx, sy = spots[idx % len(spots)]
            go(win["x"] + sx, win["y"] + sy, 35, 120)
            idx += 1
        for row in ax_list():
            if pred(row):
                return row
        if not spots:
            time.sleep(0.25)
    return None


def find_button(name, wait=8, spots=None):
    return find_el(lambda r: r["name"] == name and "button" in r["role"].lower(), wait=wait, spots=spots)


def center(row):
    return (row["x"] + row["w"] / 2, row["y"] + row["h"] / 2)


def click(row, pause=0.8):
    cx, cy = center(row)
    pt("path", f"{cx},{cy},70,70", "down", "up")
    time.sleep(pause)


def click_xy(x, y, pause=0.6):
    pt("path", f"{x},{y},70,70", "down", "up")
    time.sleep(pause)


def run_walk():
    herdr_log = open(f"{OUT}/herdr.log", "w")
    subprocess.Popen(["herdr-app"], stdout=herdr_log, stderr=subprocess.STDOUT)
    for _ in range(40):
        if refresh_win():
            break
        time.sleep(0.5)
    check("herdr-app window opened", bool(win))
    pt("place", win["id"], "1440", "820")
    time.sleep(0.8)
    refresh_win()

    lead_row = find_el(
        lambda r: "Lead agent" in r["name"] and r["x"] < win["x"] + 270,
        wait=20,
        spots=[(120, 220), (120, 260)],
    )
    check("Lead agent sidebar row appeared", lead_row is not None)
    if lead_row is not None:
        click(lead_row, pause=1.0)

    # Dismiss the startup "Updated to 0.1.21" toast at the bottom-right.
    click_xy(win["x"] + win["w"] - 34, win["y"] + win["h"] - 32, pause=0.6)

    print("\n== STEP 1: Overview compact waiting rows + bottom question pane ==", flush=True)
    ship_row = find_el(
        lambda r: "Ship checkout v2 rollout?" in r["name"] and r["x"] > win["x"] + 600,
        wait=15,
        spots=panel_spots(),
    )
    if ship_row is None:
        dump_ax("overview-missing-ship")
    check("Overview lists compact row 'Ship checkout v2 rollout?'", ship_row is not None, str(ship_row))
    if ship_row is not None:
        click(ship_row, pause=1.5)

    approve_btn = find_button("Approve", wait=10, spots=panel_spots())
    plan_chip = find_button("plan.md", wait=8, spots=panel_spots())
    checklist_chip = find_button("checklist.md", wait=8, spots=panel_spots())
    show_more_btn = find_button("Show more", wait=6, spots=panel_spots())
    if approve_btn is None or plan_chip is None:
        dump_ax("overview-question-pane")
    check("Bottom question pane opened with Approve button", approve_btn is not None, str(approve_btn))
    check("Bottom question pane lists plan.md and checklist.md under To look at", plan_chip is not None and checklist_chip is not None)
    check("Long intro folded after 4 lines with Show more", show_more_btn is not None)
    shot("01-overview-question-pane")

    print("\n== STEP 2: Open two files one after another above the question pane ==", flush=True)
    if plan_chip is not None:
        click(plan_chip, pause=1.4)
    preview_btn = find_button("Preview", wait=8, spots=[(win["w"] - 220, 58), (win["w"] - 140, 58)])
    approve_still = find_button("Approve", wait=6, spots=panel_spots())
    check("plan.md opened in Preview above the open question pane", preview_btn is not None and approve_still is not None)
    shot("02-file-plan-above")

    checklist_chip2 = find_button("checklist.md", wait=8, spots=panel_spots())
    if checklist_chip2 is not None:
        click(checklist_chip2, pause=1.4)
    checklist_tab = find_el(
        lambda r: "checklist.md" in r["name"] and r["y"] - win["y"] <= 56,
        wait=8,
        spots=[(win["w"] - 360, 26), (win["w"] - 220, 26), (win["w"] - 220, 58)],
    )
    approve_still2 = find_button("Approve", wait=6, spots=panel_spots())
    check("checklist.md replaced plan.md above the same question pane", checklist_tab is not None and approve_still2 is not None)
    shot("03-file-checklist-above")

    print("\n== STEP 3: Attention page (centered list + bottom question pane + file above) ==", flush=True)
    att_nav = find_button("Attention", wait=8, spots=[(100, 62)])
    check("Sidebar Attention button found", att_nav is not None)
    if att_nav is not None:
        click(att_nav, pause=1.4)
    att_ship = find_el(
        lambda r: "Ship checkout v2 rollout?" in r["name"] and r["x"] > win["x"] + 260,
        wait=10,
        spots=hub_spots(),
    )
    if att_ship is not None:
        click(att_ship, pause=1.2)
    att_plan = find_button("plan.md", wait=10, spots=hub_spots())
    att_approve = find_button("Approve", wait=8, spots=hub_spots())
    if att_plan is None or att_approve is None:
        dump_ax("attention-page")
    check("Attention page shows bottom question pane with plan.md and Approve", att_plan is not None and att_approve is not None)
    shot("04-attention-page")

    if att_plan is not None:
        click(att_plan, pause=1.4)
    back_btn = find_button("Back to the list", wait=8, spots=[(300, 58), (340, 58), (500, 58)])
    att_approve2 = find_button("Approve", wait=8, spots=hub_spots())
    check("Attention page opens plan.md above the question with Back button", back_btn is not None and att_approve2 is not None)
    shot("05-attention-evidence")

    print("\n== STEP 4: Low window (1440x520) keeps answer bar pinned ==", flush=True)
    pt("place", win["id"], "1440", "520")
    time.sleep(1.2)
    refresh_win()
    low_att_approve = find_button("Approve", wait=8, spots=hub_spots())
    check("Low window Attention page keeps Approve pinned in view", low_att_approve is not None, str(low_att_approve))
    shot("06-low-window-attention")

    lead_row2 = find_el(
        lambda r: "Lead agent" in r["name"] and r["x"] < win["x"] + 270,
        wait=10,
        spots=[(120, 220), (120, 260)],
    )
    if lead_row2 is not None:
        click(lead_row2, pause=1.4)
    low_ov_approve = find_button("Approve", wait=8, spots=panel_spots())
    check("Low window project panel keeps Approve pinned in view", low_ov_approve is not None, str(low_ov_approve))
    shot("07-low-window-overview")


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
