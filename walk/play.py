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


def click_xy(x, y, pause=0.7):
    pt("path", f"{x},{y},80,80", "down", "up")
    time.sleep(pause)


def drag_xy(x1, y1, x2, y2, pause=0.8):
    pt("path", f"{x1},{y1},80,80", "down", f"{x2},{y2},260,120", "up")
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

    print("\n== STEP 1: Open build.log in Files and mark lines 5-6 in Editor ==", flush=True)
    open_panel_tab("Files")
    time.sleep(1.0)
    build_row = find_el(
        lambda r: "build.log" in r["name"] and r["x"] > win["x"] + 700 and r["y"] - win["y"] > 70,
        wait=10,
        spots=[(win["w"] - 100, 140), (win["w"] - 100, 180), (win["w"] - 100, 220)],
    )
    check("build.log found in Files tree", build_row is not None, str(build_row))
    if build_row is not None:
        click(build_row, pause=1.0)
    shot("00-build-log-open")

    # Measure editor area left edge from panel tabs (Overview tab is at right-panel left + 10)
    tabs_row = find_el(lambda r: r["name"].startswith("Overview") and r["y"] - win["y"] <= 56, wait=5, spots=tab_spots())
    panel_left = (tabs_row["x"] - win["x"] - 10) if tabs_row else (win["w"] - 680)
    # Toolbar ends at y = 40 + 36 = 76; Editor line height ~20px, gutter ~52px.
    # Line 5 is around y = 76 + 10 + 4.5*20 = 176; Line 6 around y = 196.
    drag_x1 = win["x"] + panel_left + 90
    drag_x2 = win["x"] + panel_left + 290
    drag_y1 = win["y"] + 174
    drag_y2 = win["y"] + 194
    print(f"  dragging in build.log editor: ({drag_x1},{drag_y1}) -> ({drag_x2},{drag_y2})", flush=True)
    drag_xy(drag_x1, drag_y1, drag_x2, drag_y2, pause=1.0)

    about = find_el(
        lambda r: "build.log, line" in r["name"],
        wait=6,
        spots=[(panel_left + 120, win["h"] - 140), (panel_left + 120, win["h"] - 90)],
    )
    if about is None:
        # Try slightly adjusted y coordinates in case Editor top padding/line height differs slightly
        dump_ax("after-first-drag", panel_left)
        drag_xy(drag_x1, win["y"] + 158, drag_x2, win["y"] + 178, pause=1.0)
        about = find_el(
            lambda r: "build.log, line" in r["name"],
            wait=6,
            spots=[(panel_left + 120, win["h"] - 140), (panel_left + 120, win["h"] - 90)],
        )
    dump_ax("after-build-log-drag", panel_left)
    check("Marking build.log lines 5-6 opens comment editor", about is not None and "lines 5-6" in about["name"], str(about))
    shot("01-build-log-comment-editor")

    print("\n== STEP 2: Save comment on build.log lines 5-6, verify persistence across tab switch, and Send ==", flush=True)
    if about is not None:
        pt("type", "Why did this not stop the build?")
        time.sleep(0.5)
        keep_btn = find_button("Comment", wait=6, spots=[(panel_left + 380, win["h"] - 40), (panel_left + 320, win["h"] - 40)])
        check("Comment keep button found", keep_btn is not None)
        if keep_btn is not None:
            click(keep_btn, pause=0.8)

        count_btn = find_button("1 comment", wait=6, spots=[(panel_left + 70, win["h"] - 30)])
        check("Bottom bar shows 1 comment", count_btn is not None, str(count_btn))
        if count_btn is not None:
            click(count_btn, pause=0.7)
            listed = find_el(
                lambda r: "build.log, lines 5-6" in r["name"] and "Why did this not stop" in r["name"],
                wait=6,
                spots=[(panel_left + 160, win["h"] - 90)],
            )
            check("Listed comment card shows build.log, lines 5-6", listed is not None, str(listed))
            shot("02-build-log-comment-saved")

        # Switch tab to Overview and back to Files
        open_panel_tab("Overview")
        time.sleep(0.6)
        open_panel_tab("Files")
        time.sleep(0.8)
        count_after = find_button("1 comment", wait=6, spots=[(panel_left + 70, win["h"] - 30)])
        check("Comment persists after switching tabs", count_after is not None, str(count_after))

        send_btn = find_button("Send", wait=6, spots=[(panel_left + 380, win["h"] - 30), (panel_left + 420, win["h"] - 30)])
        check("Send button found", send_btn is not None, str(send_btn))
        if send_btn is not None:
            click(send_btn, pause=2.0)

        # Wait up to 8s for model.log to receive the exact formatted message
        sent_ok = False
        model_text = ""
        for _ in range(16):
            if os.path.exists(f"{OUT}/model.log"):
                with open(f"{OUT}/model.log") as f:
                    model_text = f.read()
                if "build.log, lines 5-6:" in model_text and "Team price missing" in model_text and "Why did this not stop the build?" in model_text:
                    sent_ok = True
                    break
            time.sleep(0.5)
        check("Agent received exact build.log lines 5-6 comment message with quote", sent_ok, model_text[-400:])

        sent_count = find_button("1 comment sent", wait=8, spots=[(panel_left + 80, win["h"] - 30)])
        check("Bottom bar updates to 1 comment sent", sent_count is not None, str(sent_count))
        if sent_count is not None:
            click(sent_count, pause=0.7)
        shot("03-build-log-comment-sent")

        print("\n== STEP 3: Edit build.log on disk, Refresh files, verify changed-line fallback ==", flush=True)
        log_path = os.path.expanduser("~/shop/build.log")
        with open(log_path) as f:
            old_log = f.read()
        with open(log_path, "w") as f:
            f.write(old_log.replace("1 page was left out", "0 pages left out"))
        refresh_btn = find_button("Refresh files", wait=6, spots=[(win["w"] - 24, 96), (win["w"] - 36, 96)])
        check("Refresh files button found", refresh_btn is not None)
        if refresh_btn is not None:
            click(refresh_btn, pause=1.0)
        changed_card = find_el(
            lambda r: "build.log, this passage has changed since" in r["name"],
            wait=6,
            spots=[(panel_left + 160, win["h"] - 110)],
        )
        check("Edited line shows 'build.log, this passage has changed since'", changed_card is not None, str(changed_card))
        shot("05-build-log-changed-line")

    print("\n== STEP 4: Open README.md in Source mode and comment on lines ==", flush=True)
    readme_row = find_el(
        lambda r: "README.md" in r["name"] and r["x"] > win["x"] + 700 and r["y"] - win["y"] > 70,
        wait=8,
        spots=[(win["w"] - 100, 140), (win["w"] - 100, 180)],
    )
    check("README.md found in Files tree", readme_row is not None)
    if readme_row is not None:
        click(readme_row, pause=1.0)
        source_btn = find_el(
            lambda r: r["name"] == "Source" and r["y"] - win["y"] < 90,
            wait=6,
            spots=[(win["w"] - 140, 58), (win["w"] - 180, 58), (win["w"] - 110, 58)],
        )
        check("Markdown Source toggle found", source_btn is not None, str(source_btn))
        if source_btn is not None:
            click(source_btn, pause=0.8)
            drag_xy(win["x"] + panel_left + 90, win["y"] + 94, win["x"] + panel_left + 260, win["y"] + 134, pause=1.0)
            md_about = find_el(
                lambda r: "README.md, line" in r["name"],
                wait=6,
                spots=[(panel_left + 120, win["h"] - 140), (panel_left + 120, win["h"] - 90)],
            )
            check("Marking Markdown Source lines opens comment editor", md_about is not None, str(md_about))
            if md_about is not None:
                pt("type", "Tighten the opening.")
                time.sleep(0.5)
                keep_md = find_button("Comment", wait=6, spots=[(panel_left + 380, win["h"] - 40), (panel_left + 320, win["h"] - 40)])
                if keep_md is not None:
                    click(keep_md, pause=0.7)
                md_count = find_button("1 comment", wait=6, spots=[(panel_left + 70, win["h"] - 30)])
                if md_count is not None:
                    click(md_count, pause=0.7)
            shot("04-markdown-source-comment")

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
