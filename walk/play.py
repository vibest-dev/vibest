import json
import os
import signal
import subprocess
import time
import traceback

OUT = os.environ["OUT"]
WALK = os.environ["WALK"]
APP_DIR = os.environ["HERDR_APP_DIR"]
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


def place_win(width, height=800):
    pt("place", win["id"], str(int(width)), str(int(height)))
    time.sleep(1.0)
    refresh_win()


def go(x, y, glide=60, hold=120):
    pt("path", f"{x},{y},{glide},{hold}")


def shot(name, crop=None):
    go(win["x"] + 20, win["y"] + win["h"] - 50, 60, 120)
    out = f"{OUT}/{name}.png"
    if crop is None:
        geom = f"{win['w']}x{win['h']}+{win['x']}+{win['y']}"
    else:
        cx, cy, cw, ch = crop
        geom = f"{cw}x{ch}+{win['x'] + cx}+{win['y'] + cy}"
    sh("import", "-window", "root", "-crop", geom, "+repage", out)
    print(f"  shot  {name}.png ({geom})", flush=True)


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


def find_button(name, wait=15):
    end = time.time() + wait
    spots = [(640, 400), (640, 320), (640, 480), (500, 400), (780, 400)]
    idx = 0
    while time.time() < end:
        sx, sy = spots[idx % len(spots)]
        go(win["x"] + sx, win["y"] + sy, 40, 140)
        idx += 1
        for row in ax_list():
            if row["name"] == name and "button" in row["role"].lower():
                return row
    return None


def capture_theme(mode, prefix):
    print(f"\n== {mode.upper()} THEME ==", flush=True)
    with open(f"{APP_DIR}/settings.json", "w") as f:
        json.dump({"updates": "off", "appearance": mode}, f)
    with open(f"{APP_DIR}/shared.json", "w") as f:
        json.dump({"layout": "vibest", "frame.welcomed": "skipped"}, f)

    win.clear()
    log_path = f"{OUT}/herdr-{mode}.log"
    herdr_log = open(log_path, "w")
    proc = subprocess.Popen(["herdr-app"], stdout=herdr_log, stderr=subprocess.STDOUT)
    try:
        for _ in range(40):
            if refresh_win():
                break
            time.sleep(0.5)
        check(f"{mode}: herdr-app window opened", bool(win))
        if not win:
            return
        place_win(1280, 800)

        choose_btn = find_button("Choose folder", wait=20)
        check(f"{mode}: Welcome to Vibest popup appeared (Choose folder)", choose_btn is not None, str(choose_btn))
        time.sleep(1.5)

        shot(f"{prefix}-welcome-{mode}")
        shot(f"{prefix}-welcome-{mode}-dialog", crop=(340, 140, 600, 520))
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=8)
        except subprocess.TimeoutExpired:
            proc.kill()
        herdr_log.close()
        time.sleep(1.0)
        with open(log_path) as f:
            log = f.read()
        bad_lines = [
            line
            for line in log.splitlines()
            if any(k in line for k in ("ReferenceError", "TypeError", "SyntaxError", "Uncaught", "panicked"))
        ]
        check(f"{mode}: zero JS/runtime errors in herdr-{mode}.log", len(bad_lines) == 0, "; ".join(bad_lines[:5]))


try:
    capture_theme("light", "01")
    capture_theme("dark", "02")
except Exception:
    traceback.print_exc()
    wrong.append("unhandled exception")

print("\n== SUMMARY ==", flush=True)
if wrong:
    print("wrong:", "; ".join(wrong), flush=True)
    raise SystemExit(1)
print("wrong: nothing", flush=True)
