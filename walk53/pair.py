#!/usr/bin/env python3
"""Alternate two desktop builds on this machine: a quiet letter, a busy letter, a switch.

Usage: pair.py <name-a> <root-a> <name-b> <root-b>
Writes walk-out/pair-<name-a>-<name-b>.json and prints a verdict line.
A side is clearly slower when, for a metric, its median is at least 30% and 100 ms
above the other and it lost at least two of the three pairs by 20%.
"""
import json
import os
import signal
import subprocess
import time
from pathlib import Path

OUT = Path("walk-out")
OUT.mkdir(exist_ok=True)
SOCK = "/tmp/pair.sock"
ORDER = None  # filled from argv: three pairs a,b,a,b,a,b


def log(msg):
    print(f"[{time.strftime('%H:%M:%S', time.gmtime())}] {msg}", flush=True)


def sh(cmd, timeout=120, cwd=None, env=None):
    t0 = time.monotonic()
    p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=timeout, cwd=cwd, env=env)
    return p.returncode, p.stdout, int(round((time.monotonic() - t0) * 1000))


RUNE = "rune"

def rune(command, *args, timeout=20):
    rc, out, ms = sh([RUNE, "inspect", command, "--socket", SOCK, "--compact", *args], timeout=timeout)
    if rc != 0:
        raise RuntimeError(f"rune {command} failed: {out[-500:]}")
    return json.loads(out), ms


def page():
    data, _ = rune("tree", timeout=20)
    out = []

    def walk(node):
        out.append(node)
        for c in node.get("children", []):
            walk(c)

    walk(data["tree"]["accessibility"])
    return out


def usable(node):
    return bool({"click", "set-value", "context-menu"} & set(node.get("actions", []))) and bool(node.get("name") or node.get("key"))


def find_node(nodes, *, name=None, name_contains=None, placeholder_contains=None):
    cand = [t for t in nodes if usable(t)]
    if name:
        m = [t for t in cand if t.get("name") == name]
        if m:
            return m[0]
    if name_contains:
        m = [t for t in cand if name_contains in (t.get("name") or "")]
        if m:
            return m[0]
    if placeholder_contains:
        m = [t for t in cand if placeholder_contains in (t.get("placeholder") or "")]
        if m:
            return m[0]
    return None


def until(pred, what, limit=25):
    end = time.monotonic() + limit
    while True:
        nodes = page()
        res = pred(nodes)
        if res:
            return res
        if time.monotonic() > end:
            there = [str(t.get("name", ""))[:30] for t in nodes if usable(t)][:25]
            raise TimeoutError(f"waiting for {what}: {there}")
        time.sleep(0.05)


def tap(node):
    ev = {"type": "tap", "key": node["key"]} if node.get("key") else {
        "type": "tap",
        "x": node["bounds"][0] + node["bounds"][2] / 2,
        "y": node["bounds"][1] + node["bounds"][3] / 2,
    }
    t0 = time.monotonic()
    rune("input", json.dumps([ev]))
    return int(round((time.monotonic() - t0) * 1000)), t0


def press(name=None, name_contains=None, placeholder_contains=None):
    node = until(
        lambda ns: find_node(ns, name=name, name_contains=name_contains, placeholder_contains=placeholder_contains),
        name or name_contains or placeholder_contains,
    )
    return tap(node)


def picture_after(t0):
    try:
        rune("wait", "--idle", "--timeout", "3", timeout=8)
    except Exception:
        pass
    return int(round((time.monotonic() - t0) * 1000))


def launch_desktop(root: Path):
    Path(SOCK).unlink(missing_ok=True)
    sh(["pkill", "-x", "vibest-desktop"], timeout=5)
    time.sleep(0.3)
    bin = root / "packages/desktop/target/debug/vibest-desktop"
    logf = open("/tmp/pair-desktop.log", "ab")
    proc = subprocess.Popen(
        ["bun", str(root / "acceptance/src/main.ts"), "exec", slot_name(root), ".", str(bin),
         "--realtime", "--inspect-socket", SOCK, "--size", "1280x800", "--scale", "2", "--theme", "dark"],
        stdout=logf, stderr=subprocess.STDOUT, start_new_session=True,
    )
    for _ in range(300):
        try:
            rune("wait", "--idle", "--timeout", "8", timeout=12)
            return proc
        except Exception:
            if proc.poll() is not None:
                raise RuntimeError("desktop exited:\n" + Path("/tmp/pair-desktop.log").read_text(errors="replace")[-1500:])
            time.sleep(0.1)
    raise RuntimeError("desktop did not idle")


def slot_name(root: Path) -> str:
    return root.name  # worktree directory name: old, new, ...


def stop_desktop(proc):
    try:
        os.killpg(proc.pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    sh(["pkill", "-x", "vibest-desktop"], timeout=5)
    time.sleep(0.4)


def send_busy(root: Path, ids: dict):
    cmd = "for i in $(seq 1 40); do echo working-$i; sleep 0.35; done"
    import base64, uuid
    b64 = base64.b64encode(cmd.encode()).decode()
    for title in ("Pack", "Shipping", "Counter", "Stock"):
        msg = f"Run status loop vbe-entry-run:{uuid.uuid4()}:{b64}"
        sh(["bun", str(root / "acceptance/src/main.ts"), "exec", slot_name(root), "repos/shop",
            "vibest", "send", ids[title], "--", msg], timeout=30)


def one_round(root: Path, ids: dict, label: str):
    global RUNE
    RUNE = (root / ".rune-bin").read_text().strip()
    proc = launch_desktop(root)
    try:
        until(lambda ns: find_node(ns, name_contains="Desk"), "Desk", limit=20)
        press(name_contains="Desk")
        time.sleep(0.4)
        # A relaunch opens on the chat, where the button says Show terminal.
        if find_node(page(), name="Show chat"):
            press(name="Show chat")
        until(lambda ns: find_node(ns, name="Message") or find_node(ns, placeholder_contains="follow-up"), "composer")
        press(name="Message", name_contains="Send a follow-up", placeholder_contains="follow-up")
        time.sleep(0.4)
        t0 = time.monotonic()
        rune("input", json.dumps([{"type": "type", "text": "A"}]))
        quiet_in = int(round((time.monotonic() - t0) * 1000))
        quiet_png = picture_after(t0)
        send_busy(root, ids)
        time.sleep(2.5)
        t1 = time.monotonic()
        rune("input", json.dumps([{"type": "type", "text": "B"}]))
        busy_in = int(round((time.monotonic() - t1) * 1000))
        busy_png = picture_after(t1)
        t2 = time.monotonic()
        press(name_contains="Pack")
        switch_in = int(round((time.monotonic() - t2) * 1000))
        switch_png = picture_after(t2)
        log(f"{label} quiet {quiet_in}/{quiet_png} busy {busy_in}/{busy_png} switch {switch_in}/{switch_png}")
        return {"quietIn": quiet_in, "quietPng": quiet_png, "busyIn": busy_in, "busyPng": busy_png, "switchIn": switch_in, "switchPng": switch_png}
    finally:
        stop_desktop(proc)


def median(xs):
    ys = sorted(xs)
    n = len(ys)
    return ys[n // 2] if n % 2 else (ys[n // 2 - 1] + ys[n // 2]) / 2


def clearly_slower(a_name, b_name, rounds):
    """b slower than a? rounds alternate a,b,a,b,a,b."""
    worse = {}
    for metric in ("quietPng", "busyPng", "switchPng"):
        pairs = []
        vals_a, vals_b = [], []
        for i in range(0, len(rounds) - 1, 2):
            if rounds[i]["side"] != a_name or rounds[i + 1]["side"] != b_name:
                continue
            if "error" in rounds[i] or "error" in rounds[i + 1]:
                continue
            av, bv = rounds[i][metric], rounds[i + 1][metric]
            vals_a.append(av)
            vals_b.append(bv)
            pairs.append(bv > av * 1.2 and bv > av + 100)
        lost = sum(pairs)
        med_a, med_b = (median(vals_a), median(vals_b)) if vals_a else (None, None)
        worse[metric] = {
            "pairs": len(pairs),
            "bLost": lost,
            "medianA": med_a,
            "medianB": med_b,
            "clear": bool(vals_a) and lost >= 4 and med_b > med_a * 1.3 and med_b > med_a + 100,
        }
    return worse


def main():
    import sys
    if len(sys.argv) != 5:
        raise SystemExit("usage: pair.py <name-a> <root-a> <name-b> <root-b>")
    a_name, a_root, b_name, b_root = sys.argv[1], Path(sys.argv[2]), sys.argv[3], Path(sys.argv[4])
    sides = [(a_name, a_root), (b_name, b_root)]
    ids = {}
    for name, root in sides:
        ids[name] = json.loads((Path("/tmp/dg") / root.name / "ids.json").read_text())
        global RUNE
        RUNE = (root / ".rune-bin").read_text().strip()
        log(f"smoke {name}")
        proc = launch_desktop(root)
        stop_desktop(proc)
        log(f"smoke {name} started")
    sequence = [a_name, b_name] * 6
    rounds = []
    for n, name in enumerate(sequence, 1):
        root = a_root if name == a_name else b_root
        try:
            row = one_round(root, ids[name], f"{n} {name}")
            row["side"] = name
        except Exception as e:
            log(f"{n} {name} FAILED {e}")
            row = {"side": name, "error": str(e)[:400]}
        rounds.append(row)
    worse = clearly_slower(a_name, b_name, rounds)
    clear = [m for m, info in worse.items() if info["clear"]]
    result = {"a": a_name, "b": b_name, "rounds": rounds, "worse": worse, "verdict": "slower" if clear else "alike", "clear": clear}
    dest = OUT / f"pair-{a_name}-{b_name}.json"
    dest.write_text(json.dumps(result, indent=2) + "\n")
    log(f"verdict {result['verdict']} clear={clear} -> {dest}")


if __name__ == "__main__":
    main()
