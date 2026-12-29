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


def dump_panel(tag):
    rows = [r for r in ax_list() if r["x"] > win["x"] + 500]
    print(f"  [ax {tag}]:", [(r["role"], r["name"], r["x"] - win["x"], r["y"] - win["y"]) for r in rows[:35]], flush=True)


def find_el(pred, wait=12):
    end = time.time() + wait
    while time.time() < end:
        for row in ax_list():
            if pred(row):
                return row
        time.sleep(0.3)
    return None


def center(row):
    return (row["x"] + row["w"] / 2, row["y"] + row["h"] / 2)


def click(row, pause=0.6):
    cx, cy = center(row)
    pt("path", f"{cx},{cy},100,80", "down", "up")
    time.sleep(pause)


def drag(x1, y1, x2, y2, pause=0.8):
    pt("path", f"{x1},{y1},100,80", "down", f"{x2},{y2},260,120", "up")
    time.sleep(pause)


def find_button(name, wait=8):
    return find_el(lambda r: r["name"] == name and "button" in r["role"].lower(), wait=wait)


def open_panel_tab(name):
    existing = find_el(
        lambda r: r["name"].startswith(name) and r["x"] > win["x"] + 500 and r["y"] < win["y"] + 80,
        wait=2.0,
    )
    if existing is not None:
        click(existing, pause=1.2)
        return existing
    add_btn = find_el(lambda r: r["name"] == "Add panel tab", wait=8)
    if add_btn is None:
        dump_panel(f"missing-add-{name}")
        return None
    click(add_btn, pause=0.6)
    item = find_el(lambda r: r["name"] == name, wait=6)
    if item is None:
        dump_panel(f"missing-menu-{name}")
        return None
    click(item, pause=1.2)
    return item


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

    lead_row = find_el(lambda r: "Lead agent" in r["name"] and r["x"] < win["x"] + 270, wait=20)
    check("Lead agent sidebar row appeared", lead_row is not None)
    if lead_row is not None:
        click(lead_row, pause=1.0)

    print("\n== STEP 1: Changes diff comment, inline card, agent picker, Sent state ==", flush=True)
    opened_changes = open_panel_tab("Changes")
    check("Changes panel tab opened", opened_changes is not None)
    diff_line = find_el(
        lambda r: "A deck of cards for two players in every round" in r["name"] and r["x"] > win["x"] + 500,
        wait=12,
    )
    if diff_line is None:
        dump_panel("changes")
    check("Diff line in Changes found", diff_line is not None, str(diff_line))
    if diff_line is not None:
        click(diff_line, pause=0.8)
        comment_btn = find_button("Comment", wait=8)
        check("Comment editor opened on diff line click", comment_btn is not None)
        pt("type", "Mention four players too.")
        time.sleep(0.5)
        shot("01-changes-comment-editor")
        if comment_btn is not None:
            click(comment_btn, pause=0.8)
        count_btn = find_el(lambda r: r["name"] == "1 comment", wait=8)
        check("Changes comment saved with '1 comment' bar", count_btn is not None)
        agent_btn = find_el(lambda r: r["name"].startswith("Send to:"), wait=6)
        check("Changes bar shows Send to agent picker", agent_btn is not None, str(agent_btn))
        if agent_btn is not None:
            click(agent_btn, pause=0.6)
            shot("02-changes-agent-picker")
            review_opt = find_el(lambda r: "Review agent" in r["name"] and r["x"] > win["x"] + 600, wait=6)
            if review_opt is not None:
                click(review_opt, pause=0.6)
        send_btn = find_button("Send", wait=6)
        if send_btn is not None:
            click(send_btn, pause=1.8)
        sent_count = find_el(lambda r: r["name"] == "1 comment sent", wait=10)
        sent_badge = find_el(lambda r: r["name"] == "Sent", wait=6)
        check(
            "Changes comment stays marked '1 comment sent' with Sent badge",
            sent_count is not None and sent_badge is not None,
        )
        shot("03-changes-comment-sent")

    print("\n== STEP 2: Pull request diff comment, inline card, and Send ==", flush=True)
    opened_prs = open_panel_tab("PRs")
    check("PRs tab opened", opened_prs is not None)
    pr_row = find_el(lambda r: "Include discounts" in r["name"], wait=15)
    check("PR #31 row appeared", pr_row is not None, str(pr_row))
    if pr_row is not None:
        click(pr_row, pause=1.8)
    pr_changes = find_el(lambda r: r["name"].startswith("Changes") and r["y"] > win["y"] + 90, wait=12)
    if pr_changes is None:
        dump_panel("pr-detail")
        shot("04-pr-detail-debug")
    check("PR Changes section tab found", pr_changes is not None, str(pr_changes))
    if pr_changes is not None:
        click(pr_changes, pause=1.5)
    pr_line = find_el(lambda r: "sum(discounts)" in r["name"], wait=12)
    if pr_line is None:
        dump_panel("pr-changes")
    check("PR diff line in app/cart.go found", pr_line is not None, str(pr_line))
    if pr_line is not None:
        click(pr_line, pause=0.8)
        comment_btn = find_button("Comment", wait=8)
        check("PR comment editor opened on diff line click", comment_btn is not None)
        pt("type", "Clamp negative totals to zero.")
        time.sleep(0.5)
        if comment_btn is not None:
            click(comment_btn, pause=0.8)
        pr_count = find_el(lambda r: r["name"] == "1 comment", wait=8)
        check("PR comment saved inline and in bottom bar", pr_count is not None)
        shot("04-pr-comment-inline")
        send_btn = find_button("Send", wait=6)
        if send_btn is not None:
            click(send_btn, pause=1.8)
        pr_sent = find_el(lambda r: r["name"] == "1 comment sent", wait=10)
        check("PR comment marked '1 comment sent' after Send", pr_sent is not None)
        shot("05-pr-comment-sent")

    print("\n== STEP 3: Markdown document passage comment via selection + highlight + Send ==", flush=True)
    opened_files = open_panel_tab("Files")
    check("Files tab opened", opened_files is not None)
    readme_row = find_el(lambda r: r["name"] == "README.md" and r["x"] > win["x"] + 700, wait=12)
    if readme_row is None:
        dump_panel("files")
    check("README.md row found in Files", readme_row is not None, str(readme_row))
    if readme_row is not None:
        click(readme_row, pause=1.2)
    preview_btn = find_button("Preview", wait=6)
    check("README.md opened in Markdown Preview", preview_btn is not None)
    md_x = win["x"] + 260 + int((win["w"] - 260) / 2.4) + 36
    base_y = (preview_btn["y"] + preview_btn["h"] + 62) if preview_btn is not None else (win["y"] + 150)
    comment_btn = None
    for dy in (0, 26, -24):
        drag(md_x, base_y + dy, md_x + 170, base_y + dy, pause=1.0)
        comment_btn = find_button("Comment", wait=3)
        if comment_btn is not None:
            break
    if comment_btn is None:
        pt("double", md_x + 40, base_y)
        time.sleep(1.0)
        comment_btn = find_button("Comment", wait=3)
    if comment_btn is None:
        dump_panel("markdown-after-select")
        shot("06-markdown-debug")
    check("Markdown text selection opened comment editor", comment_btn is not None)
    if comment_btn is not None:
        pt("type", "Explain the deck size here.")
        time.sleep(0.5)
        shot("06-markdown-comment-editor")
        click(comment_btn, pause=0.8)
        md_count = find_el(lambda r: r["name"] == "1 comment", wait=8)
        check("Markdown passage comment saved with '1 comment'", md_count is not None)
        if md_count is not None:
            click(md_count, pause=0.6)
        shot("07-markdown-comment-listed")
        send_btn = find_button("Send", wait=6)
        if send_btn is not None:
            click(send_btn, pause=1.8)
        md_sent = find_el(lambda r: r["name"] == "1 comment sent", wait=10)
        check("Markdown passage comment marked '1 comment sent' after Send", md_sent is not None)
        shot("08-markdown-comment-sent")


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
