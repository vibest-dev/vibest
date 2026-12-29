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


def go(x, y, glide=60, hold=120):
    pt("path", f"{x},{y},{glide},{hold}")


def shot(name, park=True):
    if park:
        go(win["x"] + 20, win["y"] + win["h"] - 50, 60, 120)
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


def dump_ax(tag, min_x=0):
    rows = [r for r in ax_list() if r["x"] >= win["x"] + min_x]
    print(
        f"  [ax {tag}]:",
        [(r["role"], r["name"], r["x"] - win["x"], r["y"] - win["y"]) for r in rows[:50]],
        flush=True,
    )


def tab_spots():
    w = win["w"]
    return [(w - 82, 26), (w - 160, 26), (w - 320, 26), (w - 460, 26), (w - 580, 26)]


def panel_spots():
    w = win["w"]
    h = win["h"]
    return [
        (w - 120, 100),
        (w - 420, 100),
        (w - 420, 200),
        (w - 420, 340),
        (w - 180, 220),
        (w - 420, h - 180),
        (w - 160, h - 120),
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
    pt("place", win["id"], "1440", "880")
    time.sleep(1.0)
    refresh_win()

    lead_row = find_el(
        lambda r: "Lead agent" in r["name"] and r["x"] < win["x"] + 270,
        wait=20,
        spots=sidebar_spots(),
    )
    check("Lead agent sidebar row appeared", lead_row is not None)
    if lead_row is not None:
        click(lead_row, pause=1.2)

    # Dismiss Herdr update toast at bottom-right
    click_xy(win["x"] + win["w"] - 34, win["y"] + win["h"] - 32, pause=0.5)

    print("\n== STEP 1: Overview alert cards (14px radius, 14/12 pad) & sidebar 32px/28px rows ==", flush=True)
    open_panel_tab("Overview")
    time.sleep(1.0)
    shot("01-overview-and-sidebar")

    print("\n== STEP 2: Sole-session project context menu (#2048 F194) ==", flush=True)
    solo_row = find_el(
        lambda r: "solo-app" in r["name"] and r["x"] < win["x"] + 270,
        wait=10,
        spots=sidebar_spots(),
    )
    check("Sidebar solo-app row found", solo_row is not None)
    if solo_row is not None:
        rclick(solo_row, pause=0.9)
        shot("02-sole-session-context-menu", park=False)
        pt("key", "53")
        time.sleep(0.5)

    print("\n== STEP 3: Start view sole harness without menu (#2048 F193) & 32px submit ==", flush=True)
    empty_row = find_el(
        lambda r: "empty-app" in r["name"] and r["x"] < win["x"] + 270,
        wait=10,
        spots=sidebar_spots(),
    )
    check("Sidebar empty-app row found", empty_row is not None)
    if empty_row is not None:
        click(empty_row, pause=1.2)
        shot("03-start-sole-harness")

    # Switch back to shop for Issues, Changes, Files, PRs
    lead_again = find_el(
        lambda r: "Lead agent" in r["name"] and r["x"] < win["x"] + 270,
        wait=10,
        spots=sidebar_spots(),
    )
    if lead_again is not None:
        click(lead_again, pause=1.0)

    print("\n== STEP 4: Issues search Enter scroll regression (#2047) & 18px badge & New issue dialog (384px) ==", flush=True)
    open_panel_tab("Issues")
    search_btn = find_button("Search issues", wait=10, spots=[(win["w"] - 560, 74), (win["w"] - 500, 74)])
    check("Issues search button found", search_btn is not None)
    if search_btn is not None:
        click(search_btn, pause=0.5)
        pt("type", "Checklist step")
        time.sleep(0.7)
        for _ in range(18):
            pt("key", "36")
            time.sleep(0.12)
        time.sleep(0.6)
        shot("04a-issues-search-scrolled")
        clear_btn = find_button("Clear issue search", wait=5, spots=[(win["w"] - 260, 74), (win["w"] - 200, 74)])
        if clear_btn is not None:
            click(clear_btn, pause=0.6)

    new_issue_btn = find_button("New issue", wait=8, spots=[(win["w"] - 30, 74), (win["w"] - 50, 74)])
    check("New issue bar icon button found", new_issue_btn is not None)
    if new_issue_btn is not None:
        click(new_issue_btn, pause=0.8)
        shot("04b-new-issue-dialog-384")
        pt("key", "53")
        time.sleep(0.5)

    i1_row = find_el(lambda r: "Ship checkout v2" in r["name"], wait=8, spots=panel_spots())
    if i1_row is not None:
        click(i1_row, pause=1.0)
        shot("04c-issue-detail-badge-18")

    print("\n== STEP 5: Changes (28px branch picker, 24px inline Seen) & Files (26px segmented) ==", flush=True)
    open_panel_tab("Changes")
    time.sleep(1.2)
    shot("05-changes")

    open_panel_tab("Files")
    time.sleep(1.0)
    readme = find_el(
        lambda r: "README.md" in r["name"] and r["x"] > win["x"] + 600 and r["y"] - win["y"] > 60,
        wait=10,
        spots=[(win["w"] - 120, 140), (win["w"] - 420, 140)],
    )
    if readme is not None:
        click(readme, pause=1.0)
    search_files = find_button("Search files", wait=8, spots=[(win["w"] - 80, 62), (win["w"] - 120, 62)])
    if search_files is not None:
        click(search_files, pause=0.7)
    shot("06-files-segmented")

    print("\n== STEP 6: PR detail (18px Open badge, bright success/destructive/warning check icons) ==", flush=True)
    open_panel_tab("PRs")
    pr31 = find_el(lambda r: "Include discounts" in r["name"], wait=12, spots=panel_spots())
    if pr31 is not None:
        click(pr31, pause=1.4)
        pr_checks = find_el(
            lambda r: r["name"].startswith("Checks") and r["y"] > win["y"] + 85,
            wait=8,
            spots=[(win["w"] - 220, 195), (win["w"] - 180, 195)] + panel_spots(),
        )
        if pr_checks is not None:
            click(pr_checks, pause=1.0)
        shot("07-pr-checks-icons")

    print("\n== STEP 7: Attention top bar 28px Open session ==", flush=True)
    attn_nav = find_el(
        lambda r: r["name"].startswith("Attention") and r["x"] < win["x"] + 270,
        wait=10,
        spots=sidebar_spots(),
    )
    if attn_nav is not None:
        click(attn_nav, pause=1.0)
        form_item = find_el(
            lambda r: "Approve checkout v2" in r["name"] and r["x"] > win["x"] + 240 and r["x"] < win["x"] + 600,
            wait=8,
            spots=[(380, 185), (380, 140), (380, 220)],
        )
        if form_item is not None:
            click(form_item, pause=1.0)
        open_btn = find_el(
            lambda r: r["name"].startswith("Open session") and "button" in r["role"].lower() and r["y"] - win["y"] < 70,
            wait=8,
            spots=[(win["w"] - 90, 32), (win["w"] - 140, 32)],
        )
        check("Attention form item has 28px Open session in top bar", open_btn is not None, str(open_btn))
        shot("08-attention-topbar")

    print("\n== STEP 8: Automation copy (#2048 F196) & 16px/24px page card (#2049) ==", flush=True)
    auto_nav = find_el(
        lambda r: r["name"].startswith("Automation") and r["x"] < win["x"] + 270,
        wait=10,
        spots=sidebar_spots(),
    )
    if auto_nav is not None:
        click(auto_nav, pause=1.0)
        shot("09a-automation-empty-copy")

        lead_id = os.environ.get("LEAD_ID", "")
        rev_id = os.environ.get("REV_ID", "")
        env = dict(os.environ)
        if lead_id:
            env["VIBEST_SESSION_ID"] = lead_id
        cmd = ["vibest", "automation", "create", "check-deliveries", "--every", "30m"]
        if rev_id:
            cmd += ["--send-to", rev_id]
        cmd += ["--", "Check delivery queue"]
        sh(*cmd, env=env, cwd=os.path.expanduser("~/shop"))
        auto_item = find_el(lambda r: "check-deliveries" in r["name"], wait=12, spots=[(360, 120), (420, 120)])
        check("Populated automation appeared live", auto_item is not None)
        if auto_item is not None:
            click(auto_item, pause=0.8)
        shot("09b-automation-card-16")

    print("\n== STEP 9: Add project dialog (576px width, 24px pad, 32px input) ==", flush=True)
    add_proj_btn = find_button("Add project", wait=8, spots=[(230, 145), (210, 145), (230, 165)])
    check("Sidebar Add project button found", add_proj_btn is not None)
    if add_proj_btn is not None:
        click(add_proj_btn, pause=1.0)
        shot("10-add-project-dialog-576")
        pt("key", "53")
        time.sleep(0.5)

    herdr_log.flush()
    with open(f"{OUT}/herdr.log") as f:
        log_text = f.read()
    js_errors = [
        line for line in log_text.splitlines()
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
