#!/usr/bin/env python3
"""Guard measurement comparing none vs both (retain_large_damage + unfocused_fps) on macos-15."""
import collections
import json
import os
import re
import signal
import socket
import statistics
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

ROOT = Path.cwd()
WALK = ROOT / "walk"
OUT = ROOT / "walk-out"
TMP = Path("/tmp/draw")
SOCK = "/tmp/draw-desktop.sock"
OUT.mkdir(parents=True, exist_ok=True)
TMP.mkdir(parents=True, exist_ok=True)

MEASURE_S = 15.0
TYPING_KEYS = 30
TYPING_GAP_MS = 1000
ROUNDS = [
    (1, ["none", "both"]),
    (2, ["both", "none"]),
]


def log(msg):
    print(f"[{time.strftime('%H:%M:%S', time.gmtime())}] {msg}", flush=True)


def run(cmd, *, check=True, env=None, timeout=120, cwd=None):
    p = subprocess.run(
        cmd,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        env=env,
        timeout=timeout,
        cwd=cwd,
    )
    if check and p.returncode != 0:
        raise RuntimeError(f"cmd failed ({p.returncode}): {cmd}\n{p.stdout[-2000:]}")
    return p.returncode, p.stdout


def speed(*args, check=True, timeout=120):
    return run([str(TMP / "speed"), *map(str, args)], check=check, timeout=timeout)


def speed_json(*args, timeout=120):
    _, out = speed(*args, timeout=timeout)
    lines = [ln for ln in out.strip().splitlines() if ln.strip().startswith("{")]
    if not lines:
        raise RuntimeError(f"no JSON from speed {args}: {out}")
    return json.loads(lines[-1])


def ask_socket(method, **params):
    with socket.socket(socket.AF_UNIX) as s:
        s.settimeout(25)
        s.connect(SOCK)
        req = {"jsonrpc": "2.0", "id": 1, "method": method, "params": params}
        s.sendall((json.dumps(req) + "\n").encode())
        raw = s.makefile().readline()
    if not raw:
        raise RuntimeError(f"empty inspect reply for {method}")
    ans = json.loads(raw)
    if "error" in ans:
        raise RuntimeError(f"inspect {method}: {ans['error']}")
    return ans["result"]


def tree_elements():
    res = ask_socket("tree")
    t = res.get("tree", res)
    return t.get("elements", [])


def tap_key(key):
    ask_socket("input", events=[{"type": "tap", "key": key}])


def find_el(els, pred):
    for el in els:
        k = el.get("key") or ""
        if pred(k):
            return k, el
    return None, None


def tap_project_row_if_needed(els):
    pk, _ = find_el(els, lambda k: k.startswith("project-") and k != "project-rows")
    if pk:
        log(f"  expanding project row {pk}")
        tap_key(pk)
        time.sleep(0.6)
        return True
    return False


def wait_and_select_row(pred, desc, timeout=25.0):
    end = time.monotonic() + timeout
    expanded = False
    while time.monotonic() < end:
        els = tree_elements()
        k, el = find_el(els, pred)
        if k:
            tap_key(k)
            time.sleep(0.6)
            return k, el
        has_group_rows = any((e.get("key") or "").startswith("session-row-") for e in els)
        if has_group_rows and not expanded:
            expanded = tap_project_row_if_needed(els)
        time.sleep(0.3)
    keys = [el.get("key") for el in tree_elements() if el.get("key")][:60]
    raise RuntimeError(f"timed out waiting for {desc}; present keys: {keys}")


def select_lead_session(env_id, ses_id, timeout=20.0):
    ses_row_key = f"session-row-session:{env_id}:{ses_id}"
    pane_prefix = f"pane-session:{env_id}:{ses_id}"
    chat_btn = f"pane-chat-session:{env_id}:{ses_id}"
    term_btn = f"pane-terminal-session:{env_id}:{ses_id}"
    end = time.monotonic() + timeout
    tapped_project = False
    while time.monotonic() < end:
        els = tree_elements()
        keys = {el.get("key") or "" for el in els}
        if pane_prefix in keys or chat_btn in keys or term_btn in keys:
            return
        if ses_row_key in keys:
            tap_key(ses_row_key)
            time.sleep(0.6)
            continue
        if not tapped_project:
            tapped_project = tap_project_row_if_needed(els)
        time.sleep(0.3)
    keys = [el.get("key") for el in tree_elements() if el.get("key")][:60]
    raise RuntimeError(f"timed out selecting lead session {ses_id}; present keys: {keys}")


def terminal_click_point(win_x, win_y, win_w, win_h):
    els = tree_elements()
    for target in ("screen", "grid"):
        for el in els:
            if el.get("key") == target and isinstance(el.get("rect"), list) and len(el["rect"]) == 4:
                rx, ry, rw, rh = el["rect"]
                if rw > 40 and rh > 40:
                    return int(win_x + rx + rw / 2), int(win_y + ry + rh / 2)
    for el in els:
        k = el.get("key") or ""
        if k.startswith("terminal-") and isinstance(el.get("rect"), list) and len(el["rect"]) == 4:
            rx, ry, rw, rh = el["rect"]
            if rw > 40 and rh > 40:
                return int(win_x + rx + rw / 2), int(win_y + ry + rh / 2)
    return win_x + int(win_w * 0.42), win_y + int(win_h * 0.5)


def ps_cpu_seconds(pid):
    _, out = run(["ps", "-o", "time=", "-p", str(pid)], check=False)
    text = out.strip()
    if not text:
        return 0.0
    total = 0.0
    for part in text.replace("-", ":").split(":"):
        total = total * 60.0 + float(part or 0.0)
    return total


def windowserver_pid():
    _, out = run(["ps", "-A", "-o", "pid=,comm="])
    for line in out.splitlines():
        if line.rstrip().endswith("/WindowServer"):
            return int(line.split()[0])
    return None


def sample_memory(pid):
    rss_kib = None
    _, out = run(["ps", "-o", "rss=", "-p", str(pid)], check=False)
    if out.strip().isdigit():
        rss_kib = int(out.strip())
    phys_mb = None
    peak_mb = None
    rc, fp = run(["footprint", str(pid)], check=False, timeout=30)
    if rc == 0:
        m = re.search(r"(?:Footprint|phys_footprint):\s*([0-9.]+)\s*([KMG])B", fp)
        if m:
            val, unit = float(m.group(1)), m.group(2)
            phys_mb = val / 1024.0 if unit == "K" else (val * 1024.0 if unit == "G" else val)
        p = re.search(r"phys_footprint_peak:\s*([0-9.]+)\s*([KMG])B", fp)
        if p:
            val, unit = float(p.group(1)), p.group(2)
            peak_mb = val / 1024.0 if unit == "K" else (val * 1024.0 if unit == "G" else val)
    return {
        "phys_footprint_mb": round(phys_mb, 2) if phys_mb is not None else None,
        "phys_footprint_peak_mb": round(peak_mb, 2) if peak_mb is not None else None,
        "rss_mb": round(rss_kib / 1024.0, 2) if rss_kib is not None else None,
    }


def pct(vals, q):
    if not vals:
        return None
    s = sorted(vals)
    idx = min(len(s) - 1, max(0, int((len(s) - 1) * q)))
    return s[idx]


def parse_obs_window(obs_path, t0_ms, t1_ms):
    gpu_meta = None
    drawn = []
    unchanged = 0
    skipped = 0
    async_gpu_by_seq = {}
    pres_by_seq = {}

    if not Path(obs_path).exists():
        return {"error": "no obs file"}

    with open(obs_path) as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                rec = json.loads(line)
            except json.JSONDecodeError:
                continue
            k = rec.get("k")
            if k == "gpu_meta":
                gpu_meta = rec
            elif k == "gpu":
                async_gpu_by_seq[rec["seq"]] = rec["gpu_us"]
            elif k == "pres":
                if rec.get("pt") is not None:
                    pres_by_seq[rec["seq"]] = rec["pt"]
            elif k == "enc":
                t = rec.get("t", 0.0)
                if t0_ms <= t <= t1_ms:
                    o = rec.get("o")
                    if o == "D":
                        drawn.append(rec)
                    elif o == "U":
                        unchanged += 1
                    elif o == "S":
                        skipped += 1

    span_s = max(0.001, (t1_ms - t0_ms) / 1000.0)
    partial = 0
    whole = 0
    dmg_vals = []
    upd_vals = []
    enc_vals = []
    i2f_vals = []
    dc_vals = []
    gpu_us_vals = []
    why_counts = collections.Counter()
    hz_vals = []

    for r in drawn:
        why = r.get("why")
        if why is None:
            partial += 1
        else:
            whole += 1
            why_counts[why] += 1
        if r.get("dmg") is not None:
            dmg_vals.append(r["dmg"])
        if r.get("upd") is not None:
            upd_vals.append(r["upd"])
        if r.get("enc") is not None:
            enc_vals.append(r["enc"])
        if r.get("i2f") is not None:
            i2f_vals.append(r["i2f"])
        if r.get("dc") is not None:
            dc_vals.append(r["dc"])
        if r.get("hz") is not None:
            hz_vals.append(r["hz"])
        g = r.get("gpu_us")
        if g is None:
            g = async_gpu_by_seq.get(r["seq"])
        if g is not None:
            gpu_us_vals.append(g)

    return {
        "gpu_meta": gpu_meta,
        "drawn": len(drawn),
        "fps": round(len(drawn) / span_s, 2),
        "unchanged": unchanged,
        "skipped": skipped,
        "partial": partial,
        "whole": whole,
        "whole_why": dict(why_counts),
        "mean_damage_pct": round(statistics.mean(dmg_vals), 1) if dmg_vals else None,
        "refresh_hz": round(statistics.median(hz_vals), 1) if hz_vals else None,
        "update_p50_ms": round(pct(upd_vals, 0.5), 2) if upd_vals else None,
        "encode_p50_ms": round(pct(enc_vals, 0.5), 2) if enc_vals else None,
        "i2f_p50_ms": round(pct(i2f_vals, 0.5), 2) if i2f_vals else None,
        "draw_calls_mean": round(statistics.mean(dc_vals), 1) if dc_vals else None,
        "gpu_samples": len(gpu_us_vals),
        "gpu_p50_ms": round(pct(gpu_us_vals, 0.5) / 1000.0, 3) if gpu_us_vals else None,
        "gpu_total_ms": round(sum(gpu_us_vals) / 1000.0, 2) if gpu_us_vals else None,
        "pres_count": sum(1 for r in drawn if r["seq"] in pres_by_seq),
    }


def correlate_internal_typing(obs_path, posted_file, heard_file):
    if not Path(posted_file).exists() or not Path(heard_file).exists():
        return {}
    posted = [float(x) * 1000.0 for x in Path(posted_file).read_text().splitlines() if x.strip()]
    heard = [float(x) * 1000.0 for x in Path(heard_file).read_text().splitlines() if x.strip()]
    if not posted:
        return {}
    heard = [h for h in heard if h >= posted[0] - 5.0]
    pres_by_seq = {}
    drawn = []
    with open(obs_path) as f:
        for line in f:
            try:
                rec = json.loads(line)
            except json.JSONDecodeError:
                continue
            if rec.get("k") == "pres" and rec.get("pt") is not None:
                pres_by_seq[rec["seq"]] = rec["pt"]
            elif rec.get("k") == "enc" and rec.get("o") == "D":
                drawn.append(rec)
    # Correlate each key with the first Drawn frame encoded after heard (or after posted).
    enc_lats = []
    pres_lats = []
    for idx, p_ms in enumerate(posted):
        nxt = posted[idx + 1] if idx + 1 < len(posted) else p_ms + 950.0
        anchor = heard[idx] if idx < len(heard) else p_ms
        match = next((r for r in drawn if anchor <= r["t"] < nxt), None)
        if match:
            enc_lats.append(match["t"] - p_ms)
            pt = pres_by_seq.get(match["seq"])
            if pt is not None and pt >= p_ms:
                pres_lats.append(pt - p_ms)
    return {
        "internal_enc_measured": len(enc_lats),
        "internal_enc_p50_ms": round(pct(enc_lats, 0.5), 1) if enc_lats else None,
        "internal_enc_p95_ms": round(pct(enc_lats, 0.95), 1) if enc_lats else None,
        "internal_pres_measured": len(pres_lats),
        "internal_pres_p50_ms": round(pct(pres_lats, 0.5), 1) if pres_lats else None,
        "internal_pres_p95_ms": round(pct(pres_lats, 0.95), 1) if pres_lats else None,
    }


def start_display():
    def launch(w, h, scale, tag):
        log_path = OUT / f"display-{tag}.txt"
        f = open(log_path, "w")
        proc = subprocess.Popen([str(TMP / "display"), str(w), str(h), str(scale)], stdout=f, stderr=subprocess.STDOUT)
        for _ in range(35):
            if log_path.exists() and "ready" in log_path.read_text():
                break
            time.sleep(0.5)
        txt = log_path.read_text() if log_path.exists() else ""
        log(f"display {tag}:\n{txt.strip()}")
        return proc, txt

    proc, _ = launch(1440, 900, 2, "2x")
    rights = speed_json("rights")
    log(f"rights after 2x display: {json.dumps(rights)}")
    if rights["pixels_w"] >= 2560 and rights["pixels_h"] >= 1440:
        scale = rights["pixels_w"] / max(1, rights["points_w"])
        win_w = min(rights["points_w"] - 40, int(round(2800 / scale)))
        win_h = min(rights["points_h"] - 60, int(round(1680 / scale)))
        if win_w * scale < 2560:
            win_w = int((2560 + scale - 1) // scale)
        if win_h * scale < 1440:
            win_h = int((1440 + scale - 1) // scale)
        return proc, rights, scale, win_w, win_h

    log("2x display did not yield >= 2560x1440 real pixels; falling back to 2560x1440@1x")
    proc.terminate()
    proc.wait(timeout=10)
    proc, _ = launch(2560, 1440, 1, "1x")
    rights = speed_json("rights")
    log(f"rights after 1x display: {json.dumps(rights)}")
    scale = rights["pixels_w"] / max(1, rights["points_w"])
    return proc, rights, scale, 2560, 1440


def start_behind(win_w):
    bx = max(40, win_w - 300)
    proc = subprocess.Popen(
        [str(TMP / "speed"), "behind", str(bx), "40", "280", "180", "45"],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        line = proc.stdout.readline()
        if "behind_ready" in line:
            break
    return proc


def stop_proc(proc):
    if proc is None:
        return
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()
            proc.wait(timeout=5)


def measure_window(pid, ws_pid, obs_path, duration_s, extra_before=None, extra_after=None):
    c0 = ps_cpu_seconds(pid)
    w0 = ps_cpu_seconds(ws_pid) if ws_pid else 0.0
    t0_ms = time.time() * 1000.0
    mono0 = time.monotonic()
    b_extra = extra_before() if extra_before else {}
    time.sleep(duration_s)
    elapsed = time.monotonic() - mono0
    t1_ms = time.time() * 1000.0
    c1 = ps_cpu_seconds(pid)
    w1 = ps_cpu_seconds(ws_pid) if ws_pid else 0.0
    a_extra = extra_after() if extra_after else {}
    mem = sample_memory(pid)
    time.sleep(0.8)  # let buffered obs lines flush
    obs = parse_obs_window(obs_path, t0_ms, t1_ms)
    return {
        "elapsed_s": round(elapsed, 2),
        "client_cpu_s": round(c1 - c0, 3),
        "client_cpu_pct": round((c1 - c0) / elapsed * 100.0, 2),
        "ws_cpu_pct": round((w1 - w0) / elapsed * 100.0, 2) if ws_pid else None,
        "memory": mem,
        "obs": obs,
        "extra_before": b_extra,
        "extra_after": a_extra,
    }


def main():
    app_bin = ROOT / "packages/desktop/target/bundle/Vibest.app/Contents/MacOS/vibest-desktop"
    if not app_bin.exists():
        alt = list((ROOT / "packages/desktop/target/bundle/Vibest.app/Contents/MacOS").iterdir())
        app_bin = alt[0]
    log(f"client binary: {app_bin}")

    # Compile macOS helper tools
    run(["clang", "-fobjc-arc", "-O", "-framework", "AppKit", "-framework", "CoreGraphics", str(WALK / "display.m"), "-o", str(TMP / "display")])
    run(
        [
            "swiftc",
            "-O",
            "-swift-version",
            "5",
            str(WALK / "speed.swift"),
            "-o",
            str(TMP / "speed"),
        ]
    )

    # Record runner environment details
    runner_info = []
    for label, cmd in [
        ("sw_vers", ["sw_vers"]),
        ("uname", ["uname", "-a"]),
        ("sysctl", ["sysctl", "machdep.cpu.brand_string", "hw.ncpu", "hw.memsize"]),
        ("displays", ["system_profiler", "SPDisplaysDataType"]),
        ("ioreg_gpu", ["sh", "-c", "ioreg -r -c IOGPU -d 2 2>&1; ioreg -r -c AGXAccelerator -d 2 2>&1; ioreg -r -c AppleParavirtGPU -d 2 2>&1"]),
    ]:
        _, out = run(cmd, check=False)
        runner_info.append(f"=== {label} ===\n{out.strip()}\n")
    (OUT / "runner-info.txt").write_text("\n".join(runner_info))

    disp_proc, rights, scale, win_w, win_h = start_display()
    world_proc = None
    try:
        # Start isolated Vibest world
        world_log = open(OUT / "world.log", "w")
        world_proc = subprocess.Popen(["bun", str(WALK / "setup-world.ts")], stdout=world_log, stderr=subprocess.STDOUT)
        for _ in range(180):
            if world_proc.poll() is not None:
                raise RuntimeError("setup-world exited early:\n" + (OUT / "world.log").read_text()[-2000:])
            if (TMP / "world.json").exists():
                break
            time.sleep(1.0)
        else:
            raise RuntimeError("timed out waiting for setup-world.ts")
        world = json.loads((TMP / "world.json").read_text())
        slot_env = world["env"]
        env_id = world["environmentId"]
        proj_id = world["projectId"]
        ses_id = world["sessionId"]
        shop_dir = world["shopDir"]
        model_url = f"http://127.0.0.1:{world['modelPort']}"
        ws_pid = windowserver_pid()
        log(f"world ready: proj={proj_id} ses={ses_id} ws_pid={ws_pid} win={win_w}x{win_h}@{scale}x")

        def release_model():
            try:
                urllib.request.urlopen(f"{model_url}/release", timeout=5).read()
            except Exception as e:
                log(f"release_model warn: {e}")

        def vibest_cmd(*args):
            _, out = run(["vibest", *args], env=slot_env, cwd=shop_dir, timeout=60)
            return out

        def current_exec_id():
            data = json.loads(vibest_cmd("ls", "--stopped"))["data"]
            one = next((s for s in data if s["sessionId"] == ses_id), None)
            ex = (one or {}).get("execution") or {}
            return ex.get("executionId") or 0

        def wait_session_done(min_exec_id=0, timeout=30.0):
            end = time.monotonic() + timeout
            while time.monotonic() < end:
                data = json.loads(vibest_cmd("ls", "--stopped"))["data"]
                one = next((s for s in data if s["sessionId"] == ses_id), None)
                ex = (one or {}).get("execution") or {}
                if (ex.get("executionId") or 0) > min_exec_id and ex.get("outcome") == "completed":
                    return
                time.sleep(0.4)
            log(f"warn: session did not report completed > {min_exec_id} within timeout")

        def hc_spawn_terminal(script_path):
            _, out = run(
                [
                    "hc",
                    "run",
                    "--bg",
                    "--keep",
                    "--no-parent",
                    "--no-notify",
                    "--label",
                    "vibest.runtime=hc",
                    "--label",
                    f"vibest.project={proj_id}",
                    "--label",
                    f"herdr.space=vibest-{proj_id}",
                    "--",
                    "python3",
                    "-I",
                    str(script_path),
                ],
                env=slot_env,
                cwd=shop_dir,
            )
            return json.loads(out)["address"]

        def hc_kill(addr):
            if addr:
                run(["hc", "kill", addr], env=slot_env, cwd=shop_dir, check=False)

        def write_desktop_prefs():
            ddir = Path(world["vibestHome"]) / "desktop"
            ddir.mkdir(parents=True, exist_ok=True)
            (ddir / "settings.json").write_text(json.dumps({"colorMode": "light"}) + "\n")
            (ddir / "state.json").write_text(
                json.dumps(
                    {
                        "window": {
                            "x": 20.0,
                            "y": 30.0,
                            "width": float(win_w),
                            "height": float(win_h),
                            "fullScreen": False,
                            "display": None,
                        }
                    }
                )
                + "\n"
            )

        all_results = {
            "rights": rights,
            "scale": scale,
            "requested_win_pt": [win_w, win_h],
            "requested_win_px": [int(round(win_w * scale)), int(round(win_h * scale))],
            "gpu_meta": None,
            "placements": [],
            "runs": [],
        }

        for round_num, variants in ROUNDS:
            for variant in variants:
                log(f"================ ROUND {round_num} · {variant} ================")
                write_desktop_prefs()
                Path(SOCK).unlink(missing_ok=True)
                obs_path = OUT / f"obs-r{round_num}-{variant}.jsonl"
                obs_path.unlink(missing_ok=True)
                dlog_path = OUT / f"desktop-r{round_num}-{variant}.log"
                dlog = open(dlog_path, "w")

                client_env = dict(slot_env)
                client_env["VIBEST_TRIAL_RETAIN_LARGE_DAMAGE"] = "1" if variant == "both" else "0"
                client_env["VIBEST_TRIAL_UNFOCUSED_FPS"] = "30" if variant == "both" else "0"
                client_env["VIBEST_TRIAL_OBS_LOG"] = str(obs_path)

                client = subprocess.Popen(
                    [str(app_bin), "--inspect-socket", SOCK],
                    env=client_env,
                    stdout=dlog,
                    stderr=subprocess.STDOUT,
                )
                run_rec = {"round": round_num, "variant": variant, "cases": {}}
                printer_addr = None
                echo_addr = None
                behind_proc = None

                try:
                    for _ in range(90):
                        if client.poll() is not None:
                            raise RuntimeError(f"client exited early:\n{dlog_path.read_text()[-2000:]}")
                        try:
                            tree_elements()
                            break
                        except Exception:
                            time.sleep(0.4)
                    else:
                        raise RuntimeError("client inspect socket never came up")

                    time.sleep(2.0)
                    speed("front", client.pid)
                    time.sleep(0.8)
                    placed = speed_json("place", client.pid, 20, 30, win_w, win_h)
                    time.sleep(1.5)
                    dlog.flush()
                    dtext = dlog_path.read_text()
                    pm = re.findall(r"trial-placement: phys=(\d+)x(\d+) scale=([0-9.]+) logical=(\d+)x(\d+)", dtext)
                    actual_phys = [int(pm[-1][0]), int(pm[-1][1])] if pm else None
                    log(f"placed={placed} actual_phys={actual_phys} (log matches={len(pm)})")
                    run_rec["placed_pt"] = placed
                    run_rec["actual_phys"] = actual_phys
                    if actual_phys:
                        all_results["placements"].append(actual_phys)

                    # Ensure the lead session pane is ready
                    select_lead_session(env_id, ses_id, timeout=20.0)

                    # -------- CASE 1: Lead's terminal writing steadily (front & behind) --------
                    log(f"[{variant} r{round_num}] Case 1: terminal_front & terminal_behind")
                    (TMP / "printer_lines.txt").unlink(missing_ok=True)
                    printer_addr = hc_spawn_terminal(WALK / "printer.py")
                    term_row_key, _ = wait_and_select_row(
                        lambda k: k.startswith("session-row-terminal:") and k.endswith(f"/{printer_addr}"),
                        f"terminal row /{printer_addr}",
                        timeout=20.0,
                    )
                    log(f"  selected {term_row_key}")
                    speed("front", client.pid)
                    time.sleep(2.5)
                    if round_num == 1:
                        run(["screencapture", "-x", "-R", f"20,30,{win_w},{win_h}", str(OUT / f"shot-terminal-{variant}.png")], check=False)
                        time.sleep(0.5)

                    def read_printer_lines():
                        p = TMP / "printer_lines.txt"
                        return {"lines": int(p.read_text().strip())} if p.exists() and p.read_text().strip().isdigit() else {"lines": 0}

                    fm_front = speed_json("frontmost")
                    m_tf = measure_window(client.pid, ws_pid, obs_path, MEASURE_S, read_printer_lines, read_printer_lines)
                    m_tf["frontmost"] = fm_front
                    m_tf["lines_delta"] = m_tf["extra_after"]["lines"] - m_tf["extra_before"]["lines"]
                    run_rec["cases"]["terminal_front"] = m_tf
                    log(f"  terminal_front: fps={m_tf['obs']['fps']} partial={m_tf['obs']['partial']} whole={m_tf['obs']['whole']} dmg={m_tf['obs']['mean_damage_pct']}% cpu={m_tf['client_cpu_pct']}% gpu={m_tf['obs']['gpu_p50_ms']}ms mem={m_tf['memory']['phys_footprint_mb']}MB lines={m_tf['lines_delta']}")

                    behind_proc = start_behind(win_w)
                    time.sleep(3.0)
                    fm_behind = speed_json("frontmost")
                    m_tb = measure_window(client.pid, ws_pid, obs_path, MEASURE_S, read_printer_lines, read_printer_lines)
                    m_tb["frontmost"] = fm_behind
                    m_tb["lines_delta"] = m_tb["extra_after"]["lines"] - m_tb["extra_before"]["lines"]
                    run_rec["cases"]["terminal_behind"] = m_tb
                    log(f"  terminal_behind: frontmost={fm_behind['name']}({fm_behind['pid']}) fps={m_tb['obs']['fps']} partial={m_tb['obs']['partial']} whole={m_tb['obs']['whole']} dmg={m_tb['obs']['mean_damage_pct']}% cpu={m_tb['client_cpu_pct']}% gpu={m_tb['obs']['gpu_p50_ms']}ms mem={m_tb['memory']['phys_footprint_mb']}MB lines={m_tb['lines_delta']}")
                    stop_proc(behind_proc)
                    behind_proc = None
                    hc_kill(printer_addr)
                    printer_addr = None
                    time.sleep(1.0)

                    # -------- CASE 2: Chat streaming (front & behind) --------
                    log(f"[{variant} r{round_num}] Case 2: chat_front & chat_behind")
                    select_lead_session(env_id, ses_id, timeout=20.0)
                    chat_btn = f"pane-chat-session:{env_id}:{ses_id}"
                    if any(el.get("key") == chat_btn for el in tree_elements()):
                        tap_key(chat_btn)
                        time.sleep(0.8)
                    speed("front", client.pid)
                    time.sleep(0.5)

                    prev_exec = current_exec_id()
                    vibest_cmd("send", ses_id, "--", f"STREAM_CHAT r{round_num}-{variant}-front")
                    time.sleep(2.5)
                    if round_num == 1:
                        run(["screencapture", "-x", "-R", f"20,30,{win_w},{win_h}", str(OUT / f"shot-chat-{variant}.png")], check=False)
                        time.sleep(0.5)
                    fm_front = speed_json("frontmost")
                    m_cf = measure_window(client.pid, ws_pid, obs_path, MEASURE_S)
                    m_cf["frontmost"] = fm_front
                    run_rec["cases"]["chat_front"] = m_cf
                    log(f"  chat_front: fps={m_cf['obs']['fps']} partial={m_cf['obs']['partial']} whole={m_cf['obs']['whole']} dmg={m_cf['obs']['mean_damage_pct']}% cpu={m_cf['client_cpu_pct']}% gpu={m_cf['obs']['gpu_p50_ms']}ms mem={m_cf['memory']['phys_footprint_mb']}MB")
                    release_model()
                    wait_session_done(prev_exec)
                    time.sleep(1.0)

                    prev_exec = current_exec_id()
                    behind_proc = start_behind(win_w)
                    vibest_cmd("send", ses_id, "--", f"STREAM_CHAT r{round_num}-{variant}-behind")
                    time.sleep(3.0)
                    fm_behind = speed_json("frontmost")
                    m_cb = measure_window(client.pid, ws_pid, obs_path, MEASURE_S)
                    m_cb["frontmost"] = fm_behind
                    run_rec["cases"]["chat_behind"] = m_cb
                    log(f"  chat_behind: frontmost={fm_behind['name']}({fm_behind['pid']}) fps={m_cb['obs']['fps']} partial={m_cb['obs']['partial']} whole={m_cb['obs']['whole']} dmg={m_cb['obs']['mean_damage_pct']}% cpu={m_cb['client_cpu_pct']}% gpu={m_cb['obs']['gpu_p50_ms']}ms mem={m_cb['memory']['phys_footprint_mb']}MB")
                    stop_proc(behind_proc)
                    behind_proc = None
                    release_model()
                    wait_session_done(prev_exec)
                    time.sleep(1.0)

                    # -------- CASE 3: Working mark moving (front & behind) --------
                    log(f"[{variant} r{round_num}] Case 3: mark_front & mark_behind")
                    speed("front", client.pid)
                    time.sleep(0.5)
                    prev_exec = current_exec_id()
                    vibest_cmd("send", ses_id, "--", f"HOLD_WORKING r{round_num}-{variant}")
                    time.sleep(3.0)
                    mark_keys = [el.get("key") for el in tree_elements() if "stop" in (el.get("key") or "")]
                    log(f"  mark active stop-keys={mark_keys}")
                    if round_num == 1:
                        run(["screencapture", "-x", "-R", f"20,30,{win_w},{win_h}", str(OUT / f"shot-mark-{variant}.png")], check=False)
                        time.sleep(0.5)
                    fm_front = speed_json("frontmost")
                    m_mf = measure_window(client.pid, ws_pid, obs_path, MEASURE_S)
                    m_mf["frontmost"] = fm_front
                    run_rec["cases"]["mark_front"] = m_mf
                    log(f"  mark_front: fps={m_mf['obs']['fps']} partial={m_mf['obs']['partial']} whole={m_mf['obs']['whole']} dmg={m_mf['obs']['mean_damage_pct']}% cpu={m_mf['client_cpu_pct']}% gpu={m_mf['obs']['gpu_p50_ms']}ms mem={m_mf['memory']['phys_footprint_mb']}MB")

                    behind_proc = start_behind(win_w)
                    time.sleep(3.0)
                    fm_behind = speed_json("frontmost")
                    m_mb = measure_window(client.pid, ws_pid, obs_path, MEASURE_S)
                    m_mb["frontmost"] = fm_behind
                    run_rec["cases"]["mark_behind"] = m_mb
                    log(f"  mark_behind: frontmost={fm_behind['name']}({fm_behind['pid']}) fps={m_mb['obs']['fps']} partial={m_mb['obs']['partial']} whole={m_mb['obs']['whole']} dmg={m_mb['obs']['mean_damage_pct']}% cpu={m_mb['client_cpu_pct']}% gpu={m_mb['obs']['gpu_p50_ms']}ms mem={m_mb['memory']['phys_footprint_mb']}MB")
                    stop_proc(behind_proc)
                    behind_proc = None
                    release_model()
                    wait_session_done(prev_exec)
                    time.sleep(1.0)

                    # -------- CASE 4: Typing (in front) --------
                    log(f"[{variant} r{round_num}] Case 4: typing")
                    heard_file = TMP / "heard.txt"
                    posted_file = TMP / "posted.txt"
                    heard_file.write_text("")
                    posted_file.write_text("")
                    echo_addr = hc_spawn_terminal(WALK / "echo.py")
                    echo_row_key, _ = wait_and_select_row(
                        lambda k: k.startswith("session-row-terminal:") and k.endswith(f"/{echo_addr}"),
                        f"echo terminal row /{echo_addr}",
                        timeout=20.0,
                    )
                    log(f"  selected {echo_row_key}")
                    speed("front", client.pid)
                    time.sleep(4.0)
                    # Click inside the actual terminal pane rect to ensure keyboard focus
                    click_x, click_y = terminal_click_point(20, 30, win_w, win_h)
                    log(f"  clicking terminal pane at ({click_x}, {click_y})")
                    speed("click", click_x, click_y)
                    time.sleep(0.5)
                    # Probe 1 key to verify echo.py receives keyboard input
                    speed_json("keys_only", 1, 100, str(TMP / "probe.txt"))
                    if not heard_file.read_text().strip():
                        log("  probe key not heard, clicking again")
                        speed("front", client.pid)
                        click_x, click_y = terminal_click_point(20, 30, win_w, win_h)
                        speed("click", click_x, click_y)
                        time.sleep(0.4)
                        speed_json("keys_only", 1, 100, str(TMP / "probe.txt"))
                    log(f"  probe heard lines: {len(heard_file.read_text().splitlines())}")
                    if round_num == 1:
                        run(["screencapture", "-x", "-R", f"20,30,{win_w},{win_h}", str(OUT / f"shot-typing-{variant}.png")], check=False)

                    heard_file.write_text("")
                    posted_file.write_text("")
                    c0 = ps_cpu_seconds(client.pid)
                    w0 = ps_cpu_seconds(ws_pid) if ws_pid else 0.0
                    t0_ms = time.time() * 1000.0
                    mono0 = time.monotonic()
                    seen_res = speed_json("seen", client.pid, TYPING_KEYS, TYPING_GAP_MS, str(heard_file), str(posted_file), timeout=90)
                    if "error" in seen_res:
                        log(f"  ScreenCaptureKit error ({seen_res['error']}), running keys_only fallback")
                        heard_file.write_text("")
                        posted_file.write_text("")
                        c0 = ps_cpu_seconds(client.pid)
                        w0 = ps_cpu_seconds(ws_pid) if ws_pid else 0.0
                        t0_ms = time.time() * 1000.0
                        mono0 = time.monotonic()
                        speed_json("keys_only", TYPING_KEYS, TYPING_GAP_MS, str(posted_file), timeout=90)
                    elapsed = time.monotonic() - mono0
                    t1_ms = time.time() * 1000.0
                    c1 = ps_cpu_seconds(client.pid)
                    w1 = ps_cpu_seconds(ws_pid) if ws_pid else 0.0
                    mem = sample_memory(client.pid)
                    time.sleep(0.8)
                    obs_t = parse_obs_window(obs_path, t0_ms, t1_ms)
                    internal_t = correlate_internal_typing(obs_path, posted_file, heard_file)
                    m_typ = {
                        "elapsed_s": round(elapsed, 2),
                        "client_cpu_s": round(c1 - c0, 3),
                        "client_cpu_pct": round((c1 - c0) / elapsed * 100.0, 2),
                        "ws_cpu_pct": round((w1 - w0) / elapsed * 100.0, 2) if ws_pid else None,
                        "memory": mem,
                        "obs": obs_t,
                        "seen": seen_res,
                        "internal": internal_t,
                    }
                    run_rec["cases"]["typing"] = m_typ
                    log(f"  typing: seen={seen_res.get('measured')}/{seen_res.get('total')} p50={seen_res.get('p50_ms')}ms p95={seen_res.get('p95_ms')}ms heard_p50={seen_res.get('heard_p50_ms')}ms internal_pres_p50={internal_t.get('internal_pres_p50_ms')}ms fps={obs_t['fps']} dmg={obs_t['mean_damage_pct']}% cpu={m_typ['client_cpu_pct']}% mem={mem['phys_footprint_mb']}MB")

                    if all_results["gpu_meta"] is None and obs_t.get("gpu_meta"):
                        all_results["gpu_meta"] = obs_t["gpu_meta"]
                    for cdata in run_rec["cases"].values():
                        if all_results["gpu_meta"] is None and cdata["obs"].get("gpu_meta"):
                            all_results["gpu_meta"] = cdata["obs"]["gpu_meta"]

                    all_results["runs"].append(run_rec)
                finally:
                    stop_proc(behind_proc)
                    hc_kill(printer_addr)
                    hc_kill(echo_addr)
                    stop_proc(client)
                    dlog.close()
                    time.sleep(2.0)

        (OUT / "results.json").write_text(json.dumps(all_results, indent=2) + "\n")
        write_summary(all_results)
        log("ALL MEASUREMENTS COMPLETE")
    finally:
        stop_proc(world_proc)
        stop_proc(disp_proc)


def write_summary(res):
    case_order = [
        ("terminal_front", "Lead terminal · front"),
        ("terminal_behind", "Lead terminal · behind"),
        ("chat_front", "Chat streaming · front"),
        ("chat_behind", "Chat streaming · behind"),
        ("mark_front", "Working mark · front"),
        ("mark_behind", "Working mark · behind"),
        ("typing", "Typing (30 keys, 1s gap)"),
    ]
    by_var = {"none": collections.defaultdict(list), "both": collections.defaultdict(list)}
    for r in res["runs"]:
        v = r["variant"]
        for ck, cdata in r["cases"].items():
            by_var[v][ck].append(cdata)

    def avg(xs):
        xs = [x for x in xs if x is not None]
        return statistics.mean(xs) if xs else None

    def fmt(val, suffix="", dec=1):
        if val is None:
            return "n/a"
        return f"{val:.{dec}f}{suffix}"

    lines = [
        "# Drawing switches guard measurement (`none` vs `both`)",
        "",
        f"- Display: `{res['rights']['points_w']}x{res['rights']['points_h']}` pt -> `{res['rights']['pixels_w']}x{res['rights']['pixels_h']}` px @ `{res['rights']['refresh_hz']}` Hz (`scale={res['scale']}`)",
        f"- Window placements (physical px): `{res['placements']}`",
        f"- Metal device: `{res['rights']['metal_name']}` (unified={res['rights']['metal_unified_memory']}, stage_counters={res['rights']['metal_stage_counters']})",
        f"- Rune GpuMeta: `{json.dumps(res['gpu_meta'])}`",
        "",
        "| Case | Variant | Client CPU % (r1 / r2) | WS CPU % | GPU p50 ms | Frames (fps) | Partial / Whole | Mean dmg % | Mem phys (peak) MB | Key→pic p50 (p95) ms |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for ck, label in case_order:
        for v in ("none", "both"):
            items = by_var[v][ck]
            if not items:
                continue
            cpus = [x["client_cpu_pct"] for x in items]
            ws = avg([x["ws_cpu_pct"] for x in items])
            gpu = avg([x["obs"]["gpu_p50_ms"] for x in items])
            drawn = avg([x["obs"]["drawn"] for x in items])
            fps = avg([x["obs"]["fps"] for x in items])
            part = avg([x["obs"]["partial"] for x in items])
            whole = avg([x["obs"]["whole"] for x in items])
            dmg = avg([x["obs"]["mean_damage_pct"] for x in items])
            mem = avg([x["memory"]["phys_footprint_mb"] for x in items])
            peak = avg([x["memory"]["phys_footprint_peak_mb"] for x in items])
            cpu_str = f"{fmt(avg(cpus), '%')} ({' / '.join(fmt(c) for c in cpus)})"
            if ck == "typing":
                p50 = avg([x["seen"].get("p50_ms") for x in items])
                p95 = avg([x["seen"].get("p95_ms") for x in items])
                meas = "/".join(f"{x['seen'].get('measured', 0)}/{x['seen'].get('total', 0)}" for x in items)
                if p50 is not None:
                    lat_str = f"{fmt(p50)} ({fmt(p95)}) [{meas}]"
                else:
                    ip50 = avg([x["internal"].get("internal_pres_p50_ms") for x in items])
                    ip95 = avg([x["internal"].get("internal_pres_p95_ms") for x in items])
                    lat_str = f"int {fmt(ip50)} ({fmt(ip95)})"
            else:
                lat_str = "—"
            whys = collections.Counter()
            for x in items:
                for wk, wv in (x["obs"].get("whole_why") or {}).items():
                    whys[wk] += wv
            why_str = ", ".join(f"{k}:{v}" for k, v in whys.most_common(3)) or "—"
            lines.append(
                f"| {label} | `{v}` | {cpu_str} | {fmt(ws, '%')} | {fmt(gpu, '', 3)} | {fmt(drawn, '', 0)} ({fmt(fps)}) | {fmt(part, '', 0)} / {fmt(whole, '', 0)} ({why_str}) | {fmt(dmg, '%')} | {fmt(mem)} ({fmt(peak)}) | {lat_str} |"
            )

    summary = "\n".join(lines) + "\n"
    (OUT / "summary.md").write_text(summary)
    print("\n" + summary, flush=True)


if __name__ == "__main__":
    main()
