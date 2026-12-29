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
    return [(110, 90), (110, 150), (110, 180), (110, 220)]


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

    shop_row = find_el(
        lambda r: "shop" in r["name"] and r["x"] < win["x"] + 270,
        wait=20,
        spots=sidebar_spots(),
    )
    check("shop sidebar row appeared", shop_row is not None, str(shop_row))
    if shop_row is not None:
        click(shop_row, pause=1.0)

    click_xy(win["x"] + win["w"] - 34, win["y"] + win["h"] - 32, pause=0.5)

    print("\n== STEP 1: build.log drag part of line 5, Ctrl+C copy (no focus steal), then lines 5-6 Comment + Ctrl+V ==", flush=True)
    open_panel_tab("Files")
    time.sleep(1.0)
    tree_x = win["x"] + win["w"] - 120
    click_xy(tree_x, win["y"] + 194, pause=1.0)
    file_actions = find_button("File actions", wait=8, spots=[(win["w"] - 100, 62), (win["w"] - 130, 62)])
    check("build.log opened in Files editor", file_actions is not None, str(file_actions))

    tabs_row = find_el(lambda r: r["name"].startswith("Overview") and r["y"] - win["y"] <= 56, wait=5, spots=tab_spots())
    panel_left = (tabs_row["x"] - win["x"] - 10) if tabs_row else (win["w"] - 680)

    # Drag part of line 5 ("/pricing: Team price missing") -> copy with Ctrl+C while selection stays focused!
    drag_xy(win["x"] + panel_left + 190, win["y"] + 194, win["x"] + panel_left + 360, win["y"] + 194, pause=0.8)
    start_btn_1 = find_button("Comment", wait=6, spots=[(panel_left + 390, win["h"] - 35)])
    cancel_not_shown = find_button("Cancel", wait=1.5, spots=[(panel_left + 320, win["h"] - 35)]) is None
    check("Drag on build.log shows selection prompt without textarea field", start_btn_1 is not None and cancel_not_shown, f"start={start_btn_1} no_cancel={cancel_not_shown}")
    pt("key", "c", "ctrl")
    time.sleep(0.4)
    shot("01a-build-log-selection-prompt")

    # Drag lines 5-6 -> prompt updates to build.log, lines 5-6 (still no field!)
    drag_xy(win["x"] + panel_left + 90, win["y"] + 194, win["x"] + panel_left + 290, win["y"] + 214, pause=0.8)
    start_btn_2 = find_button("Comment", wait=6, spots=[(panel_left + 390, win["h"] - 35)])
    cancel_still_hidden = find_button("Cancel", wait=1.5, spots=[(panel_left + 320, win["h"] - 35)]) is None
    check("Dragging lines 5-6 keeps selection prompt without textarea", start_btn_2 is not None and cancel_still_hidden)
    shot("01b-build-log-lines-5-6-prompt")

    # Click Comment on selection prompt -> opens field with focus -> Ctrl+V pastes copied part of line 5!
    if start_btn_2 is not None:
        click(start_btn_2, pause=0.8)
        cancel_btn = find_button("Cancel", wait=6, spots=[(panel_left + 320, win["h"] - 40)])
        keep_btn = find_button("Comment", wait=6, spots=[(panel_left + 390, win["h"] - 40)])
        check("Clicking Comment opens comment editor field", cancel_btn is not None and keep_btn is not None)
        pt("key", "v", "ctrl")
        time.sleep(0.4)
        pt("type", " - why did this not stop the build?")
        time.sleep(0.5)
        shot("01c-build-log-comment-editor-pasted")
        if keep_btn is not None:
            click(keep_btn, pause=0.8)

        count_btn = find_button("1 comment", wait=6, spots=[(panel_left + 70, win["h"] - 30)])
        check("Bottom bar shows 1 comment", count_btn is not None, str(count_btn))
        if count_btn is not None:
            click(count_btn, pause=0.7)
            listed = find_el(
                lambda r: "build.log, lines 5-6" in r["name"] and "price" in r["name"] and "why did this not stop" in r["name"],
                wait=6,
                spots=[(panel_left + 160, win["h"] - 95)],
            )
            dump_ax("after-build-log-pasted-save", panel_left)
            check("Saved comment card has build.log, lines 5-6 AND pasted text from Ctrl+C", listed is not None, str(listed))
            shot("01d-build-log-comment-saved")

        send_btn = find_button("Send", wait=6, spots=[(panel_left + 400, win["h"] - 30)])
        if send_btn is not None:
            click(send_btn, pause=2.0)

        sent_ok = False
        model_text = ""
        for _ in range(16):
            if os.path.exists(f"{OUT}/model.log"):
                with open(f"{OUT}/model.log") as f:
                    model_text = f.read()
                if (
                    "build.log, lines 5-6:" in model_text
                    and "> 09:41:12  error  /pricing: Team price missing" in model_text
                    and "> 09:41:12  error  1 page was left out" in model_text
                    and "why did this not stop the build?" in model_text
                ):
                    sent_ok = True
                    break
            time.sleep(0.5)
        check("Agent received build.log lines 5-6 message with quote", sent_ok, model_text[-600:])

    print("\n== STEP 2: Markdown Preview drag -> Ctrl+C copy -> Comment -> Ctrl+V paste -> save ==", flush=True)
    click_xy(tree_x, win["y"] + 166, pause=1.0)
    source_btn = find_el(
        lambda r: r["name"] == "Source" and r["y"] - win["y"] < 95,
        wait=6,
        spots=[(win["w"] - 160, 62), (win["w"] - 200, 62), (win["w"] - 130, 62)],
    )
    check("README.md opened in Preview (Source toggle visible)", source_btn is not None, str(source_btn))
    # Drag across "A deck of cards for two players." in Markdown Preview (~y=142)
    drag_xy(win["x"] + panel_left + 20, win["y"] + 142, win["x"] + panel_left + 170, win["y"] + 142, pause=0.8)
    md_start_btn = find_button("Comment", wait=6, spots=[(panel_left + 390, win["h"] - 35)])
    md_no_cancel = find_button("Cancel", wait=1.5, spots=[(panel_left + 320, win["h"] - 35)]) is None
    if md_start_btn is None:
        # Try slightly different y in case heading spacing differs
        drag_xy(win["x"] + panel_left + 20, win["y"] + 156, win["x"] + panel_left + 170, win["y"] + 156, pause=0.8)
        md_start_btn = find_button("Comment", wait=6, spots=[(panel_left + 390, win["h"] - 35)])
        md_no_cancel = find_button("Cancel", wait=1.5, spots=[(panel_left + 320, win["h"] - 35)]) is None
    check("Markdown Preview drag shows selection prompt without textarea", md_start_btn is not None and md_no_cancel, f"btn={md_start_btn} no_cancel={md_no_cancel}")
    pt("key", "c", "ctrl")
    time.sleep(0.4)
    shot("02a-markdown-preview-selection-prompt")

    if md_start_btn is not None:
        click(md_start_btn, pause=0.8)
        md_cancel = find_button("Cancel", wait=6, spots=[(panel_left + 320, win["h"] - 40)])
        md_keep = find_button("Comment", wait=6, spots=[(panel_left + 390, win["h"] - 40)])
        check("Clicking Comment in Markdown Preview opens focused textarea", md_cancel is not None and md_keep is not None)
        pt("key", "v", "ctrl")
        time.sleep(0.4)
        pt("type", " - mention 4 players")
        time.sleep(0.5)
        shot("02b-markdown-preview-comment-pasted")
        if md_keep is not None:
            click(md_keep, pause=0.8)
        md_count = find_button("1 comment", wait=6, spots=[(panel_left + 70, win["h"] - 30)])
        check("Markdown Preview bottom bar shows 1 comment", md_count is not None, str(md_count))
        if md_count is not None:
            click(md_count, pause=0.7)
            md_card = find_el(
                lambda r: "README.md," in r["name"] and "deck" in r["name"].lower() and "mention 4 players" in r["name"],
                wait=6,
                spots=[(panel_left + 160, win["h"] - 95)],
            )
            dump_ax("after-md-preview-save", panel_left)
            check("Markdown Preview saved comment has pasted text from Ctrl+C", md_card is not None, str(md_card))
            shot("02c-markdown-preview-comment-saved")

    print("\n== STEP 3: Markdown Source selection prompt + comment ==", flush=True)
    if source_btn is not None:
        click(source_btn, pause=0.8)
        drag_xy(win["x"] + panel_left + 90, win["y"] + 94, win["x"] + panel_left + 260, win["y"] + 134, pause=0.8)
        src_start = find_button("Comment", wait=6, spots=[(panel_left + 390, win["h"] - 35)])
        check("Markdown Source drag shows selection prompt", src_start is not None, str(src_start))
        if src_start is not None:
            click(src_start, pause=0.8)
            pt("type", "Tighten the opening.")
            time.sleep(0.4)
            src_keep = find_button("Comment", wait=6, spots=[(panel_left + 390, win["h"] - 40)])
            if src_keep is not None:
                click(src_keep, pause=0.8)
        md_two = find_button("2 comments", wait=6, spots=[(panel_left + 80, win["h"] - 30)])
        check("Markdown keeps both Preview passage and Source line comments (2 comments)", md_two is not None, str(md_two))
        if md_two is not None:
            click(md_two, pause=0.7)
        shot("03-markdown-mixed-comments")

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
