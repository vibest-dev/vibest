import json
import os
import signal
import subprocess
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


def sh(*args, wait=60, env=None, cwd=None):
    done = subprocess.run(
        [str(a) for a in args],
        capture_output=True,
        text=True,
        timeout=wait,
        stdin=subprocess.DEVNULL,
        env=env,
        cwd=cwd,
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


def place_win(width, height=880):
    pt("place", win["id"], str(int(width)), str(int(height)))
    time.sleep(1.0)
    refresh_win()


def go(x, y, glide=60, hold=120):
    pt("path", f"{x},{y},{glide},{hold}")


def shot(name, park=True):
    if park:
        go(win["x"] + 20, win["y"] + win["h"] - 50, 60, 120)
    out = f"{OUT}/{name}.png"
    sh("import", "-window", "root", "-crop", f"{win['w']}x{win['h']}+{win['x']}+{win['y']}", "+repage", out)
    print(f"  shot  {name}.png ({win['w']}x{win['h']})", flush=True)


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


def dump_ax(tag, min_x=0):
    rows = [r for r in ax_list() if r["x"] >= win["x"] + min_x]
    print(
        f"  [ax {tag}]:",
        [(r["role"], r["name"], r["x"] - win["x"], r["y"] - win["y"], r["w"], r["h"]) for r in rows[:60]],
        flush=True,
    )


def tab_spots():
    w = win["w"]
    return [(w - 82, 26), (w - 160, 26), (w - 260, 26), (w - 380, 26), (w - 500, 26)]


def panel_spots():
    w = win["w"]
    h = win["h"]
    return [
        (w - 60, 74),
        (w - 140, 74),
        (w - 240, 74),
        (w - 140, 180),
        (w - 240, 180),
        (w - 380, 140),
        (w - 420, 220),
        (w - 160, h - 180),
    ]


def sidebar_spots():
    return [(110, 90), (110, 150), (110, 220), (110, 290), (110, 360)]


def find_el(pred, wait=12, spots=None):
    end = time.time() + wait
    idx = 0
    while time.time() < end:
        if spots:
            sx, sy = spots[idx % len(spots)]
            go(win["x"] + sx, win["y"] + sy, 40, 140)
            idx += 1
        for row in ax_list():
            if pred(row):
                return row
        if not spots:
            time.sleep(0.3)
    return None


def find_button(name, wait=8, spots=None):
    return find_el(lambda r: r["name"] == name and "button" in r["role"].lower(), wait=wait, spots=spots)


def center(row):
    return (row["x"] + row["w"] / 2, row["y"] + row["h"] / 2)


def click(row, pause=0.8):
    cx, cy = center(row)
    pt("path", f"{cx},{cy},80,80", "down", "up")
    time.sleep(pause)


def rclick(row, pause=0.8):
    cx, cy = center(row)
    pt("path", f"{cx},{cy},80,80", "rdown", "rup")
    time.sleep(pause)


def click_xy(x, y, pause=0.7):
    pt("path", f"{x},{y},80,80", "down", "up")
    time.sleep(pause)


def open_panel_tab(name):
    existing = find_el(
        lambda r: r["name"].startswith(name) and r["x"] > win["x"] + 300 and r["y"] - win["y"] <= 56,
        wait=2.5,
        spots=tab_spots(),
    )
    if existing is not None:
        click(existing, pause=1.2)
        return existing
    add_btn = find_el(lambda r: r["name"] == "Add panel tab", wait=8, spots=tab_spots())
    if add_btn is None:
        dump_ax(f"missing-add-{name}", 300)
        return None
    click(add_btn, pause=0.7)
    ax_x = add_btn["x"] - win["x"]
    menu_spots = [(ax_x - dx, y) for y in (70, 110, 150, 190, 230) for dx in (0, 60)]
    item = find_el(lambda r: r["name"] == name and r["y"] - win["y"] > 35, wait=8, spots=menu_spots)
    if item is None:
        dump_ax(f"missing-menu-{name}", 300)
        return None
    click(item, pause=1.2)
    return item


def run_walk():
    herdr_log = open(f"{OUT}/herdr.log", "w")
    subprocess.Popen(["herdr-app"], stdout=herdr_log, stderr=subprocess.STDOUT)
    for _ in range(40):
        if refresh_win():
            break
        time.sleep(0.5)
    check("herdr-app window opened", bool(win))
    place_win(1440, 880)

    lead_row = find_el(
        lambda r: "Lead agent" in r["name"] and r["x"] < win["x"] + 270,
        wait=20,
        spots=sidebar_spots(),
    )
    check("Lead agent sidebar row appeared", lead_row is not None)
    if lead_row is not None:
        click(lead_row, pause=1.2)

    click_xy(win["x"] + win["w"] - 34, win["y"] + win["h"] - 32, pause=0.5)

    print("\n== STEP 1: Sole-session project context menu order (#2051) ==", flush=True)
    solo_row = find_el(
        lambda r: "solo-app" in r["name"] and r["x"] < win["x"] + 270,
        wait=10,
        spots=sidebar_spots(),
    )
    check("Sidebar solo-app row found", solo_row is not None)
    if solo_row is not None:
        rclick(solo_row, pause=0.9)
        shot("01-sole-session-context-menu", park=False)
        pt("key", "53")
        time.sleep(0.5)

    print("\n== STEP 2: New issue dialog rounded corners (#2049) ==", flush=True)
    open_panel_tab("Issues")
    new_issue_btn = find_button("New issue", wait=8, spots=[(win["w"] - 30, 74), (win["w"] - 50, 74)])
    check("New issue bar icon button found", new_issue_btn is not None)
    if new_issue_btn is not None:
        click(new_issue_btn, pause=0.8)
        shot("02-new-issue-dialog-corners")
        pt("key", "53")
        time.sleep(0.5)

    print("\n== STEP 3: Add project dialog rounded corners (#2049) ==", flush=True)
    add_proj_btn = find_button("Add project", wait=8, spots=[(230, 145), (210, 145), (230, 165)])
    check("Sidebar Add project button found", add_proj_btn is not None)
    if add_proj_btn is not None:
        click(add_proj_btn, pause=1.0)
        shot("03-add-project-dialog-corners")
        pt("key", "53")
        time.sleep(0.5)

    print("\n== STEP 4: PR detail wide (Start an agent in header) ==", flush=True)
    open_panel_tab("PRs")
    pr31 = find_el(lambda r: "Include discounts" in r["name"], wait=12, spots=panel_spots())
    check("PR #31 row found", pr31 is not None)
    if pr31 is not None:
        click(pr31, pause=1.4)
        pr_start_wide = find_button("Start an agent", wait=8, spots=panel_spots())
        pr_refresh_wide = find_button("Refresh", wait=8, spots=panel_spots())
        check(
            "Wide PR detail keeps Start an agent on header line",
            pr_start_wide is not None and pr_refresh_wide is not None and abs(pr_start_wide["y"] - pr_refresh_wide["y"]) <= 8,
            f"start={pr_start_wide} refresh={pr_refresh_wide}",
        )
        shot("04-pr-detail-wide")

        print("\n== STEP 5: PR detail beside list when narrow (detail < 420px) ==", flush=True)
        place_win(1525, 880)
        time.sleep(0.8)
        pr_start_beside = find_button("Start an agent", wait=8, spots=[(win["w"] - 560, 180), (win["w"] - 640, 180)] + panel_spots())
        pr_refresh_beside = find_button("Refresh", wait=8, spots=[(win["w"] - 400, 74), (win["w"] - 360, 74)] + panel_spots())
        toggle_btn = find_el(lambda r: r["name"] in ("Hide list", "Show list"), wait=6, spots=[(win["w"] - 350, 74)] + panel_spots())
        dump_ax("pr-beside-narrow", win["w"] - 760)
        check("Beside-list toggle visible at 1525px", toggle_btn is not None, str(toggle_btn))
        check(
            "Narrow beside-list PR detail moves Start an agent below header",
            pr_start_beside is not None and pr_refresh_beside is not None and pr_start_beside["y"] > pr_refresh_beside["y"] + 30,
            f"start={pr_start_beside} refresh={pr_refresh_beside}",
        )
        shot("05-pr-detail-beside-narrow")

        print("\n== STEP 6: PR detail at 300px right panel (#2049 review) ==", flush=True)
        place_win(820, 880)
        time.sleep(0.8)
        back_btn = find_button("Back to the list", wait=8, spots=[(win["w"] - 280, 62), (win["w"] - 260, 62)])
        if back_btn is not None:
            panel_left = (back_btn["x"] - win["x"]) - 8
            measured = win["w"] - panel_left
            print(f"  measured right panel width at {win['w']}: {measured}px (left={panel_left})", flush=True)
            if abs(measured - 300) > 4:
                target_w = max(780, win["w"] + (300 - measured))
                place_win(target_w, 880)
                time.sleep(0.8)
                back_btn = find_button("Back to the list", wait=8, spots=[(win["w"] - 280, 62), (win["w"] - 260, 62)])
                if back_btn is not None:
                    panel_left = (back_btn["x"] - win["x"]) - 8
                    measured = win["w"] - panel_left
                    print(f"  adjusted right panel width at {win['w']}: {measured}px (left={panel_left})", flush=True)

        pr_start_300 = find_button(
            "Start an agent",
            wait=8,
            spots=[(win["w"] - 220, 175), (win["w"] - 140, 175), (win["w"] - 220, 215), (win["w"] - 140, 215)],
        )
        pr_refresh_300 = find_button("Refresh", wait=8, spots=[(win["w"] - 24, 62), (win["w"] - 40, 62)])
        dump_ax("pr-300px", max(0, win["w"] - 320))
        check(
            "300px PR header keeps Back and Refresh on one line inside window",
            back_btn is not None
            and pr_refresh_300 is not None
            and abs(back_btn["y"] - pr_refresh_300["y"]) <= 6
            and pr_refresh_300["x"] + pr_refresh_300["w"] <= win["x"] + win["w"] + 2,
            f"back={back_btn} refresh={pr_refresh_300} win_right={win['x'] + win['w']}",
        )
        check(
            "300px PR detail moves Start an agent cleanly to action row below header",
            pr_start_300 is not None
            and pr_refresh_300 is not None
            and pr_start_300["y"] > pr_refresh_300["y"] + 30
            and pr_start_300["x"] + pr_start_300["w"] <= win["x"] + win["w"] + 2,
            f"start={pr_start_300} refresh={pr_refresh_300}",
        )
        shot("06-pr-detail-300px")

    herdr_log.flush()
    with open(f"{OUT}/herdr.log") as f:
        log_text = f.read()
    js_errors = [
        line
        for line in log_text.splitlines()
        if any(tok in line for tok in ("TypeError", "ReferenceError", "SyntaxError", "Uncaught", "panicked at"))
    ]
    check("Zero JS/runtime errors in herdr.log", len(js_errors) == 0, "; ".join(js_errors[:3]))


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
