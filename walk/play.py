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
    return [(110, 90), (110, 150), (110, 230), (110, 320), (110, 400)]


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

    # Dismiss Herdr update toast at bottom-right so it never covers controls
    click_xy(win["x"] + win["w"] - 34, win["y"] + win["h"] - 32, pause=0.5)

    print("\n== STEP 1: Overview (Needs-you 4px card spacing) ==", flush=True)
    opened_overview = open_panel_tab("Overview")
    check("Overview tab opened", opened_overview is not None)
    time.sleep(1.2)
    shot("01-overview")

    print("\n== STEP 2: Issues list, hover Start an agent, Board columns & out-of-sight pills, Issue detail ==", flush=True)
    opened_issues = open_panel_tab("Issues")
    check("Issues tab opened", opened_issues is not None)
    i1_row = find_el(lambda r: "Ship checkout v2" in r["name"], wait=10, spots=panel_spots())
    check("Issue I-1 row appeared", i1_row is not None)
    shot("02a-issues-list")

    i2_row = find_el(lambda r: "Fix cart discount rounding" in r["name"], wait=6, spots=panel_spots())
    check("Issue I-2 row appeared", i2_row is not None)
    if i2_row is not None:
        go(i2_row["x"] + 120, i2_row["y"] + i2_row["h"] / 2, 60, 260)
        time.sleep(0.5)
        start_btn = find_el(lambda r: "Start an agent" in r["name"], wait=5)
        check("Hover 'Start an agent' button appeared on unassigned I-2", start_btn is not None)
        shot("02b-issues-hover-start", park=False)

    board_btn = find_button("Show issue board", wait=8, spots=[(win["w"] - 60, 74), (win["w"] - 100, 74), (win["w"] - 140, 74)])
    if board_btn is None:
        dump_ax("issues-toolbar", 500)
    check("Show issue board toggle found", board_btn is not None)
    if board_btn is not None:
        click(board_btn, pause=1.0)
        shot("03a-issues-board")
        away_pill = find_el(
            lambda r: any(s in r["name"] for s in ("Todo", "Backlog", "Done"))
            and "button" in r["role"].lower()
            and r["x"] > win["x"] + 500
            and r["y"] - win["y"] < 170,
            wait=6,
            spots=[(win["w"] - 420, 112), (win["w"] - 260, 112), (win["w"] - 160, 74)],
        )
        check("Board out-of-sight column pill appeared", away_pill is not None, str(away_pill))
        if away_pill is not None:
            click(away_pill, pause=0.9)
            shot("03b-issues-board-pill-clicked")
        list_btn = find_button("Show issue list", wait=6, spots=[(win["w"] - 60, 74), (win["w"] - 100, 74)])
        if list_btn is not None:
            click(list_btn, pause=0.8)

    i1_again = find_el(lambda r: "Ship checkout v2" in r["name"], wait=8, spots=panel_spots())
    if i1_again is not None:
        click(i1_again, pause=1.0)
        shot("04-issue-detail")

    print("\n== STEP 3: Changes (file name before folder, D destructive red, 4px group count, 32px commit box) ==", flush=True)
    opened_changes = open_panel_tab("Changes")
    check("Changes tab opened", opened_changes is not None)
    time.sleep(1.5)
    shot("05-changes")

    print("\n== STEP 4: Files (ghost Open diff, 24px breadcrumbs, segmented Preview/Source & Names/Contents, 32px search) ==", flush=True)
    opened_files = open_panel_tab("Files")
    check("Files tab opened", opened_files is not None)
    open_diff_btn = find_button("Open diff", wait=10, spots=panel_spots())
    check("Files empty viewer shows ghost 'Open diff' button", open_diff_btn is not None)
    shot("06a-files-uncommitted")

    readme_row = find_el(
        lambda r: "README.md" in r["name"] and r["x"] > win["x"] + 600 and r["y"] - win["y"] > 60,
        wait=10,
        spots=[(win["w"] - 120, 140), (win["w"] - 420, 140)],
    )
    if readme_row is not None:
        click(readme_row, pause=1.2)
    search_files_btn = find_button("Search files", wait=8, spots=[(win["w"] - 80, 62), (win["w"] - 120, 62)])
    check("Files 'Search files' toggle found", search_files_btn is not None)
    if search_files_btn is not None:
        click(search_files_btn, pause=0.8)
    names_btn = find_button("Names", wait=6, spots=[(win["w"] - 160, 108), (win["w"] - 100, 108)])
    check("Files segmented 'Names' control appeared", names_btn is not None)
    shot("06b-files-markdown-search")

    print("\n== STEP 5: Library (single-box recent cards, document breadcrumbs + segmented Preview/Source) ==", flush=True)
    opened_library = open_panel_tab("Library")
    check("Library tab opened", opened_library is not None)
    time.sleep(1.2)
    shot("07a-library-cards")
    retry_doc = find_el(lambda r: "retry-policy" in r["name"].lower(), wait=8, spots=panel_spots())
    check("Library retry-policy.md card/row found", retry_doc is not None)
    if retry_doc is not None:
        click(retry_doc, pause=1.2)
        shot("07b-library-doc-breadcrumbs")

    print("\n== STEP 6: PRs list & detail (tinted badges, destructive red check, plain path lines, 8px alignment) ==", flush=True)
    opened_prs = open_panel_tab("PRs")
    check("PRs tab opened", opened_prs is not None)
    pr31 = find_el(lambda r: "Include discounts" in r["name"], wait=12, spots=panel_spots())
    check("PR #31 appeared in PRs list", pr31 is not None)
    shot("08a-prs-list")
    if pr31 is not None:
        click(pr31, pause=1.5)
        shot("08b-pr-detail-overview")
        pr_changes = find_el(
            lambda r: r["name"].startswith("Changes") and r["y"] > win["y"] + 85,
            wait=8,
            spots=panel_spots(),
        )
        check("PR Changes section tab found", pr_changes is not None)
        if pr_changes is not None:
            click(pr_changes, pause=1.2)
            shot("08c-pr-detail-changes")
        pr_checks = find_el(
            lambda r: r["name"].startswith("Checks") and r["y"] > win["y"] + 85,
            wait=8,
            spots=[(win["w"] - 220, 195), (win["w"] - 180, 195)] + panel_spots(),
        )
        check("PR Checks section tab found", pr_checks is not None)
        if pr_checks is not None:
            click(pr_checks, pause=1.0)
            shot("08d-pr-detail-checks")

    print("\n== STEP 7: Attention page (aligned list, unboxed detail, title first, Open session in page bar) ==", flush=True)
    attn_nav = find_el(
        lambda r: r["name"].startswith("Attention") and r["x"] < win["x"] + 270,
        wait=10,
        spots=sidebar_spots(),
    )
    check("Sidebar Attention row found", attn_nav is not None)
    if attn_nav is not None:
        click(attn_nav, pause=1.2)
        shot("09a-attention-no-form")
        form_item = find_el(
            lambda r: "Approve checkout v2" in r["name"] and r["x"] > win["x"] + 240 and r["x"] < win["x"] + 600,
            wait=8,
            spots=[(380, 185), (380, 140), (380, 220)],
        )
        check("Attention form item row found", form_item is not None)
        if form_item is not None:
            click(form_item, pause=1.0)
        open_sess_btn = find_button(
            "Open session",
            wait=8,
            spots=[(win["w"] - 90, 32), (win["w"] - 140, 32), (win["w"] - 180, 40)],
        )
        check(
            "Attention form item puts 'Open session' in top bar",
            open_sess_btn is not None and open_sess_btn["y"] - win["y"] < 70,
            str(open_sess_btn),
        )
        shot("09b-attention-form-topbar")

    print("\n== STEP 8: Automation empty state, then live populated Automation ==", flush=True)
    auto_nav = find_el(
        lambda r: r["name"].startswith("Automation") and r["x"] < win["x"] + 270,
        wait=10,
        spots=sidebar_spots(),
    )
    check("Sidebar Automation row found", auto_nav is not None)
    if auto_nav is not None:
        click(auto_nav, pause=1.0)
        empty_auto = find_el(
            lambda r: "No automations yet." in r["name"],
            wait=8,
            spots=[(840, 460), (840, 500), (840, 420)],
        )
        check("Automation centred empty state shown", empty_auto is not None)
        shot("10a-automation-empty")

        lead_id = os.environ.get("LEAD_ID", "")
        rev_id = os.environ.get("REV_ID", "")
        env = dict(os.environ)
        if lead_id:
            env["VIBEST_SESSION_ID"] = lead_id
        cmd = ["vibest", "automation", "create", "check-deliveries", "--every", "30m"]
        if rev_id:
            cmd += ["--send-to", rev_id]
        cmd += ["--", "Check delivery queue"]
        out_create = sh(*cmd, env=env, cwd=os.path.expanduser("~/shop"))
        print("  created automation:", out_create, flush=True)
        auto_item = find_el(lambda r: "check-deliveries" in r["name"], wait=12, spots=[(360, 120), (420, 120)])
        check("Populated automation appeared live", auto_item is not None)
        if auto_item is not None:
            click(auto_item, pause=0.8)
        shot("10b-automation-populated")

    print("\n== STEP 9: Empty project Agents empty state ==", flush=True)
    empty_proj = find_el(
        lambda r: "empty-app" in r["name"] and r["x"] < win["x"] + 270,
        wait=10,
        spots=sidebar_spots(),
    )
    check("Sidebar empty-app project found", empty_proj is not None)
    if empty_proj is not None:
        click(empty_proj, pause=1.0)
        opened_agents = open_panel_tab("Agents")
        check("Agents tab opened on empty-app", opened_agents is not None)
        empty_agents = find_el(
            lambda r: r["name"] in ("No conversation open", "No agents yet"),
            wait=8,
            spots=[(win["w"] - 320, win["h"] // 2), (win["w"] - 320, win["h"] // 2 + 30)],
        )
        check("Agents centred empty state rendered cleanly", empty_agents is not None, str(empty_agents))
        shot("11-agents-empty")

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
