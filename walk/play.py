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


def go(x, y, glide=60, hold=120):
    pt("path", f"{x},{y},{glide},{hold}")


def shot(name, move_away=True):
    if move_away:
        go(win["x"] + 500, win["y"] + 400, 60, 120)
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
            r = json.loads(line)
            if r["y"] >= win["y"] - 1 and r["w"] > 0 and r["h"] > 0:
                out.append(r)
        except Exception:
            pass
    return out


def dump_ax(tag):
    rows = ax_list()
    print(f"  [ax {tag}]:", [(r["role"], r["name"], r["x"] - win["x"], r["y"] - win["y"]) for r in rows[:45]], flush=True)


def sidebar_spots():
    return [(120, 200), (120, 240), (120, 280), (120, 320)]


def menu_spots_near(row):
    cx = (row["x"] + row["w"] / 2) - win["x"]
    cy = (row["y"] + row["h"] / 2) - win["y"]
    return [(cx + dx, cy + dy) for dy in (20, 60, 100, 150, 200) for dx in (40, 120)]


def find_el(pred, wait=12, spots=None):
    end = time.time() + wait
    idx = 0
    while time.time() < end:
        if spots:
            sx, sy = spots[idx % len(spots)]
            go(win["x"] + sx, win["y"] + sy, 40, 120)
            idx += 1
        for row in ax_list():
            if pred(row):
                return row
        if not spots:
            time.sleep(0.3)
    return None


def center(row):
    return (row["x"] + row["w"] / 2, row["y"] + row["h"] / 2)


def click(row, pause=0.7):
    cx, cy = center(row)
    pt("path", f"{cx},{cy},80,80", "down", "up")
    time.sleep(pause)


def rclick(row, pause=0.7):
    cx, cy = center(row)
    pt("path", f"{cx},{cy},80,80", "rdown", "rup")
    time.sleep(pause)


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

    toast_x = find_el(
        lambda r: r["x"] - win["x"] > win["w"] - 80 and r["y"] - win["y"] > win["h"] - 80,
        wait=2.0,
        spots=[(win["w"] - 35, win["h"] - 32)],
    )
    if toast_x is not None:
        click(toast_x, pause=0.5)

    print("\n== STEP 1: Session row Rename… ==", flush=True)
    lead_row = find_el(
        lambda r: "Lead agent" in r["name"] and r["x"] < win["x"] + 270,
        wait=20,
        spots=sidebar_spots(),
    )
    check("Lead agent sidebar row appeared", lead_row is not None, str(lead_row))
    if lead_row is not None:
        click(lead_row, pause=0.8)
        rclick(lead_row, pause=0.8)
        rename_item = find_el(lambda r: r["name"].startswith("Rename…"), wait=8, spots=menu_spots_near(lead_row))
        if rename_item is None:
            dump_ax("session-menu")
        check("Session menu shows Rename…", rename_item is not None, str(rename_item))
        if rename_item is not None:
            click(rename_item, pause=0.8)
            name_input = find_el(
                lambda r: r["name"] == "Name" and r["x"] < win["x"] + 270,
                wait=8,
                spots=[(120, lead_row["y"] - win["y"] + 12)],
            )
            if name_input is None:
                dump_ax("session-rename-input")
            check("Inline Name input appeared on session row", name_input is not None, str(name_input))
            pt("type", "Release lead")
            time.sleep(0.5)
            shot("01-session-rename-input", move_away=False)
            pt("key", "36")
            time.sleep(0.9)
            renamed_row = find_el(
                lambda r: "Release lead" in r["name"] and r["x"] < win["x"] + 270,
                wait=8,
                spots=sidebar_spots(),
            )
            if renamed_row is None:
                dump_ax("after-session-rename")
            check("Session row renamed to Release lead", renamed_row is not None, str(renamed_row))
            shot("02-session-renamed")

    print("\n== STEP 2: One-line project Rename session… ==", flush=True)
    garden_row = find_el(
        lambda r: "garden" in r["name"].lower() and r["x"] < win["x"] + 270,
        wait=12,
        spots=sidebar_spots(),
    )
    if garden_row is None:
        dump_ax("missing-garden")
    check("One-line garden project row appeared", garden_row is not None, str(garden_row))
    if garden_row is not None:
        rclick(garden_row, pause=0.8)
        rename_ses = find_el(
            lambda r: r["name"].startswith("Rename session…"),
            wait=8,
            spots=menu_spots_near(garden_row),
        )
        if rename_ses is None:
            dump_ax("one-line-menu")
        check("One-line project menu shows Rename session…", rename_ses is not None, str(rename_ses))
        if rename_ses is not None:
            click(rename_ses, pause=0.8)
            name_input = find_el(
                lambda r: r["name"] == "Name" and r["x"] < win["x"] + 270,
                wait=8,
                spots=[(120, garden_row["y"] - win["y"] + 12)],
            )
            if name_input is None:
                dump_ax("one-line-rename-input")
            check("Inline Name input appeared on one-line project row", name_input is not None, str(name_input))
            pt("type", "Garden deploy")
            time.sleep(0.5)
            shot("03-one-line-rename-input", move_away=False)
            pt("key", "36")
            time.sleep(0.9)
            click(garden_row, pause=1.0)
            topbar_renamed = find_el(
                lambda r: "Garden deploy" in r["name"] and r["x"] > win["x"] + 250 and r["y"] - win["y"] < 80,
                wait=8,
                spots=[(360, 26), (480, 26)],
            )
            if topbar_renamed is None:
                dump_ax("after-one-line-rename")
            check("One-line session renamed to Garden deploy in topbar", topbar_renamed is not None, str(topbar_renamed))
            shot("04-one-line-renamed")

    print("\n== STEP 3: Project Color submenu ==", flush=True)
    shop_row = find_el(
        lambda r: "shop" in r["name"].lower() and r["x"] < win["x"] + 270,
        wait=10,
        spots=sidebar_spots(),
    )
    check("shop project row found", shop_row is not None, str(shop_row))
    if shop_row is not None:
        rclick(shop_row, pause=0.8)
        color_item = find_el(lambda r: r["name"].startswith("Color"), wait=8, spots=menu_spots_near(shop_row))
        if color_item is None:
            dump_ax("project-menu-color")
        check("Project menu shows Color", color_item is not None, str(color_item))
        if color_item is not None:
            click(color_item, pause=0.8)
            violet = find_el(lambda r: r["name"].startswith("Violet"), wait=8, spots=menu_spots_near(color_item))
            usual = find_el(lambda r: r["name"].startswith("Usual color"), wait=4, spots=menu_spots_near(color_item))
            if violet is None:
                dump_ax("color-submenu")
            check("Color submenu shows Violet and Usual color", violet is not None and usual is not None)
            shot("05-color-menu", move_away=False)
            if violet is not None:
                click(violet, pause=0.8)
                shot("06-project-colored")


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
