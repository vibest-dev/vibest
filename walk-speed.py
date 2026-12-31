#!/usr/bin/env python3
"""Round 45 desktop speed & weight walk — matches round 29/21 methodology on current main."""
import base64
import concurrent.futures
import json
import os
import re
import signal
import subprocess
import threading
import time
import uuid
from pathlib import Path

ROOT = Path.cwd()
WORK = Path("/tmp/dg/op/work")
PICTURES = WORK / "pictures"
OUT = ROOT / "walk-out"
SOCK = "/tmp/desktop.sock"
DESKTOP_BIN = ROOT / "packages/desktop/target/debug/vibest-desktop"
OUT.mkdir(parents=True, exist_ok=True)

AGENTS = ["Desk", "Pack", "Shipping", "Counter", "Stock", "Tickets", "Returns", "Labels", "Review"]
TARGET_BATCHES = 530
TARGET_MANIFESTS = 89
ACTIVE_WINDOW_S = 690
QUIET_SOAK_S = 5400  # 90 minutes (3m settle + 87m quiet, including full 60m hour-two 30m->90m)
SCRIPT_START = time.monotonic()
HARD_STOP_MONO = SCRIPT_START + 135 * 60  # finish warm relaunch cleanly before 170m job timeout


def log(msg):
    print(f"[{time.strftime('%H:%M:%S', time.gmtime())}] {msg}", flush=True)


def sh(cmd, timeout=120, check=False, env=None):
    t0 = time.monotonic()
    p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=timeout, env=env)
    ms = int(round((time.monotonic() - t0) * 1000))
    if check and p.returncode != 0:
        raise RuntimeError(f"cmd failed ({p.returncode}): {cmd}\n{p.stdout[-1500:]}")
    return p.returncode, p.stdout, ms


def slot_exec(subdir, shell_cmd, timeout=120):
    return sh(["bun", str(ROOT / "acceptance/src/main.ts"), "exec", "op", subdir, "sh", "-c", shell_cmd], timeout=timeout)


def rune(command, *args, timeout=20):
    rc, out, ms = sh(["rune", "inspect", command, "--socket", SOCK, "--compact", *args], timeout=timeout)
    if rc != 0:
        raise RuntimeError(f"rune inspect {command} failed: {out.strip()}")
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


def dump_names(label, all_text=False):
    nodes = page()
    lines = []
    for t in nodes:
        if all_text or usable(t):
            name = t.get("name", "")
            val = t.get("value", "")
            ph = t.get("placeholder", "")
            if not (name or val or t.get("key")):
                continue
            vpart = f' = "{val[:80]}"' if isinstance(val, str) and val else ""
            ppart = f' ph="{ph[:40]}"' if isinstance(ph, str) and ph else ""
            lines.append(f'{name[:100]!r}{vpart}{ppart}  key={t.get("key","")}  ({t.get("role","")})')
    (OUT / f"names-{label}.txt").write_text("\n".join(lines) + "\n")
    return nodes


def until(pred, what, limit=25):
    end = time.monotonic() + limit
    while True:
        nodes = page()
        res = pred(nodes)
        if res:
            return res, nodes
        if time.monotonic() > end:
            there = [f'{t.get("name","")[:35]}[{t.get("key","")}]' for t in nodes if usable(t)][:40]
            raise TimeoutError(f"Timed out waiting for {what}. Present: {there}")
        time.sleep(0.05)


def wait_word(word, times=1, limit=25):
    rx = re.compile(rf"(?<!\w){re.escape(word)}(?!\w)")

    def pred(nodes):
        c = sum(1 for t in nodes if any(rx.search(str(t.get(k, ""))) for k in ("name", "value", "placeholder")))
        return c >= times

    t0 = time.monotonic()
    until(pred, f"word {word!r} x{times}", limit=limit)
    return int(round((time.monotonic() - t0) * 1000))


def tap_node(node):
    if node.get("key"):
        ev = {"type": "tap", "key": node["key"]}
    else:
        x, y, w, h = node["bounds"]
        ev = {"type": "tap", "x": x + w / 2, "y": y + h / 2}
    t0 = time.monotonic()
    rune("input", json.dumps([ev]))
    return int(round((time.monotonic() - t0) * 1000)), t0


def find_node(nodes, *, key=None, name=None, key_prefix=None, name_contains=None, placeholder_contains=None):
    cand = [t for t in nodes if usable(t)]
    if key:
        m = [t for t in cand if t.get("key") == key]
        if m:
            return m[0]
    if key_prefix:
        m = [t for t in cand if (t.get("key") or "").startswith(key_prefix)]
        if m:
            return m[0]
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


def scroll_into_view(find_fn, what, max_wheels=35):
    """Scroll right-hand Agents panel via wheel events until target bounds lie inside [55, 765]."""
    for _ in range(max_wheels):
        node, _ = until(find_fn, what, limit=20)
        b = node.get("bounds") or [0, 0, 0, 0]
        x, y, w, h = b
        if x < 700:
            return node
        if y + h > 765:
            dy = -max(350, min(900, int((y + h) - 650)))
            rune("input", json.dumps([{"type": "wheel", "x": 1020, "y": 400, "dy": dy}]))
            time.sleep(0.08)
        elif y < 55:
            dy = max(350, min(900, int(150 - y)))
            rune("input", json.dumps([{"type": "wheel", "x": 1020, "y": 400, "dy": dy}]))
            time.sleep(0.08)
        else:
            return node
    node, _ = until(find_fn, what, limit=20)
    return node


def press_key_or_name(key=None, name=None, name_contains=None, placeholder_contains=None, limit=20):
    def pred(nodes):
        return find_node(nodes, key=key, name=name, name_contains=name_contains, placeholder_contains=placeholder_contains)

    node = scroll_into_view(pred, f"control key={key} name={name} contains={name_contains}")
    return tap_node(node)


def snap_only(stem, wait_idle_s=3):
    file = PICTURES / f"{stem}.png"
    idle_timed_out = False
    if wait_idle_s > 0:
        try:
            rune("wait", "--idle", "--timeout", str(wait_idle_s), timeout=wait_idle_s + 5)
        except Exception:
            idle_timed_out = True
    rune("snap", str(file), timeout=20)
    return file, idle_timed_out


def get_pids():
    rc1, out1, _ = sh(["pgrep", "-n", "-x", "vibestd"])
    rc2, out2, _ = sh(["pgrep", "-n", "-x", "vibest-desktop"])
    vp = int(out1.strip()) if rc1 == 0 and out1.strip() else None
    dp = int(out2.strip()) if rc2 == 0 and out2.strip() else None
    return vp, dp


def read_stat(pid):
    raw = Path(f"/proc/{pid}/stat").read_text()
    rp = raw.rfind(")")
    head = raw[:rp + 1]
    fields = raw[rp + 2:].split()
    return f"{head} {fields[11]} {fields[12]} {fields[19]} {fields[21]}"


def fd_count(pid):
    try:
        return len(os.listdir(f"/proc/{pid}/fd"))
    except Exception:
        return -1


def sample_threads(pid, label):
    trows = []
    tdir = Path(f"/proc/{pid}/task")
    if tdir.exists():
        for td in tdir.iterdir():
            try:
                raw = (td / "stat").read_text()
                lp, rp = raw.find("("), raw.rfind(")")
                comm = raw[lp + 1:rp]
                flds = raw[rp + 2:].split()
                ticks = int(flds[11]) + int(flds[12])
                trows.append((ticks, td.name, comm))
            except Exception:
                pass
    trows.sort(reverse=True)
    out = [f"# {label} threads (pid={pid}) TID COMM CPU_S"]
    for ticks, tid, comm in trows[:18]:
        out.append(f"{tid:>5} {comm:<16} {ticks / 100.0:8.2f}")
    return out


def sample_cost(filename, vp, dp, with_threads=False):
    lines = [
        time.strftime("%a %b %d %H:%M:%S UTC %Y", time.gmtime()),
        f"mono_s={time.monotonic() - SCRIPT_START:.3f} fds: vibestd={fd_count(vp)} desktop={fd_count(dp)}",
    ]
    _, ps_out, _ = sh(["ps", "-p", f"{vp},{dp}", "-o", "pid,comm,etimes,rss,vsz,time"])
    lines.append(ps_out.strip())
    for p in (vp, dp):
        try:
            lines.append(read_stat(p))
        except Exception as e:
            lines.append(f"{p} stat error: {e}")
    for path in ("/tmp/batches", "/tmp/closed"):
        c = sum(1 for _ in open(path)) if os.path.exists(path) else 0
        lines.append(f"{c:4d} {path}")
    if with_threads:
        lines.extend(sample_threads(dp, "desktop"))
        lines.extend(sample_threads(vp, "vibestd"))
    text = "\n".join(lines) + "\n"
    (OUT / filename).write_text(text)
    log(f"Sampled {filename}:\n" + "\n".join(lines[1:6]))
    return text


def vibest_result(sid):
    rc, out, _ = slot_exec("repos/shop", f"vibest result {sid}")
    if rc != 0:
        return None
    try:
        return json.loads(out)
    except Exception:
        return None


def wait_exec_complete(sid, min_exec=1, timeout=45):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        r = vibest_result(sid)
        rep = (r or {}).get("reply") or {}
        if (rep.get("executionId") or 0) >= min_exec and rep.get("outcome") == "completed":
            return rep.get("executionId")
        time.sleep(0.15)
    raise TimeoutError(f"session {sid} did not complete exec >= {min_exec}")


def launch_desktop():
    Path("/tmp/desktop.sock").unlink(missing_ok=True)
    t0 = time.monotonic()
    logf = open("/tmp/desktop.log", "ab")
    subprocess.Popen(
        [
            "bun", str(ROOT / "acceptance/src/main.ts"), "exec", "op", ".", str(DESKTOP_BIN),
            "--realtime", "--inspect-socket", SOCK, "--size", "1280x800", "--scale", "2", "--theme", "dark",
        ],
        stdout=logf, stderr=subprocess.STDOUT, start_new_session=True,
    )
    idle_ms = None
    for _ in range(300):
        try:
            rune("wait", "--idle", "--timeout", "10", timeout=12)
            idle_ms = int(round((time.monotonic() - t0) * 1000))
            break
        except Exception:
            time.sleep(0.1)
    if idle_ms is None:
        raise RuntimeError("vibest-desktop did not reach idle:\n" + Path("/tmp/desktop.log").read_text()[-2000:])
    return t0, idle_ms


def main():
    commit = subprocess.check_output(["git", "log", "-1", "--format=%h %s"], text=True).strip()
    log(f"Round 45 desktop speed start on main {commit}")
    timings = {"commit": commit, "startedUtc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}

    # 1. Seed slot
    t_seed0 = time.monotonic()
    slot_log = open("/tmp/slot.log", "wb")
    slot_proc = subprocess.Popen(["bun", str(ROOT / "setup-slot.ts")], stdout=slot_log, stderr=subprocess.STDOUT, start_new_session=True)
    ready = False
    for _ in range(900):
        if Path("/tmp/slot.log").exists():
            txt = Path("/tmp/slot.log").read_text(errors="replace")
            if "ready (" in txt:
                ready = True
                break
        if slot_proc.poll() is not None:
            break
        time.sleep(0.2)
    if not ready:
        txt = Path("/tmp/slot.log").read_text(errors="replace") if Path("/tmp/slot.log").exists() else ""
        (OUT / "slot-error.log").write_text(txt)
        log("setup-slot.ts failed:\n" + txt[-4000:])
        raise RuntimeError("setup-slot.ts did not become ready")
    timings["seedMs"] = int(round((time.monotonic() - t_seed0) * 1000))
    log(f"Slot seeded and ready in {timings['seedMs']} ms")
    PICTURES.mkdir(parents=True, exist_ok=True)

    # 2. Cold launch desktop client
    t_launch, first_idle_ms = launch_desktop()
    snap_only("start-first", wait_idle_s=0)
    first_png_ms = int(round((time.monotonic() - t_launch) * 1000))
    timings["firstIdleMs"] = first_idle_ms
    timings["firstPngMs"] = first_png_ms
    vp, dp = get_pids()
    log(f"Desktop idle in {first_idle_ms} ms, first PNG {first_png_ms} ms; PIDs vibestd={vp} desktop={dp}")
    timings["vibestdPid"] = vp
    timings["desktopPid"] = dp

    rem = 12.0 - (time.monotonic() - t_launch)
    if rem > 0:
        time.sleep(rem)
    sample_cost("start-12s.txt", vp, dp, with_threads=True)
    snap_only("start")
    dump_names("start")

    # 3. Launch Dispatch + 9 related station colleagues
    rc, out, _ = slot_exec("repos/shop", 'vibest api session.launch --harness pi --runtime hc --title Dispatch --prompt "Lead morning dispatch."')
    if rc != 0:
        raise RuntimeError(f"Failed launching Dispatch: {out}")
    dispatch_id = re.search(r"ses_[0-9A-Za-z]{26}", out).group(0)
    wait_exec_complete(dispatch_id, 1, timeout=60)
    log(f"Dispatch ready: {dispatch_id}")

    _, ls_out, _ = slot_exec("repos/shop", "vibest ls")
    env_id = json.loads(ls_out)["data"][0]["environmentId"]
    log(f"Environment ID: {env_id}")

    shop_proj_key = f"project-environment:{env_id}:/tmp/dg/op/work/repos/shop"

    def find_dispatch_row(ns):
        return (
            find_node(ns, key=f"session-row-session:{env_id}:{dispatch_id}")
            or find_node(ns, key=shop_proj_key)
            or find_node(ns, name_contains="Dispatch")
        )

    dnode, _ = until(find_dispatch_row, "Dispatch sidebar row")
    tap_node(dnode)
    time.sleep(0.5)
    _, t_sc = press_key_or_name(key="pane-chat", name="Show chat")
    until(
        lambda ns: (find_node(ns, name="Message") or find_node(ns, placeholder_contains="follow-up")) is not None
        and any("ok" in str(t.get("name", "")) for t in ns),
        "Dispatch chat ok",
    )
    timings["showChatOkMs"] = int(round((time.monotonic() - t_sc) * 1000))
    log(f"Dispatch Show chat -> ok: {timings['showChatOkMs']} ms")

    agent_ids = {"Dispatch": dispatch_id}

    def spawn_child(title):
        cmd = f'VIBEST_SESSION_ID={dispatch_id} vibest run --harness pi --worktree {dispatch_id} --title "{title}" -- "Check {title.lower()} pickup."'
        rc, out, _ = slot_exec("repos/shop", cmd, timeout=90)
        if rc != 0:
            raise RuntimeError(f"spawn {title} failed: {out}")
        sid = re.search(r"ses_[0-9A-Za-z]{26}", out).group(0)
        wait_exec_complete(sid, 1, timeout=60)
        return title, sid

    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        for title, sid in pool.map(spawn_child, AGENTS):
            agent_ids[title] = sid
            log(f"Colleague ready: {title} = {sid}")

    _, t_ag = press_key_or_name(key="tab-agents", name="Agents")
    wait_word("Desk", 1, limit=20)
    timings["agentsToDeskMs"] = int(round((time.monotonic() - t_ag) * 1000))
    log(f"Agents -> Desk listed: {timings['agentsToDeskMs']} ms")
    snap_only("ten")
    dump_names("ten")

    def find_agent(nodes, title):
        sid = agent_ids[title]
        keys = [f"agent-{env_id}:{sid}", f"session-row-session:{env_id}:{sid}"]
        if title == "Dispatch":
            keys.append(shop_proj_key)
        for k in keys:
            n = find_node(nodes, key=k)
            if n:
                return n
        return find_node(nodes, name=title) or find_node(nodes, name_contains=title)

    # First switch from each colleague's terminal to Chat -> its own prompt
    first_chat = {}
    for title in AGENTS:
        node = scroll_into_view(lambda ns, t=title: find_agent(ns, t), f"agent {title}")
        tap_node(node)
        time.sleep(0.35)
        _, t0 = press_key_or_name(key="pane-chat", name="Show chat")
        want = f"Check {title.lower()} pickup"
        until(
            lambda ns, w=want: (find_node(ns, name="Message") or find_node(ns, placeholder_contains="follow-up")) is not None
            and any(w in str(t.get("name", "")) or w in str(t.get("value", "")) for t in ns),
            f"{title} chat prompt",
        )
        ms = int(round((time.monotonic() - t0) * 1000))
        first_chat[title] = ms
        log(f"First Terminal->Chat {title}: {ms} ms")
    timings["firstChatMs"] = first_chat

    node = scroll_into_view(lambda ns: find_agent(ns, "Dispatch"), "Dispatch")
    tap_node(node)
    time.sleep(0.5)

    # 4. Ten switches (no record.start contention so llvmpipe idle times are true client times)
    switch_order = AGENTS + ["Dispatch"]
    switch_lines = []
    for title in switch_order:
        node = scroll_into_view(lambda ns, t=title: find_agent(ns, t), f"switch {title}")
        in_ms, t0 = tap_node(node)
        _, to1 = snap_only(title, wait_idle_s=3)
        png1_ms = int(round((time.monotonic() - t0) * 1000))
        snap_only(f"{title}-2", wait_idle_s=0)
        png2_ms = int(round((time.monotonic() - t0) * 1000))
        nodes = page()
        expected = "Lead morning dispatch" if title == "Dispatch" else f"Check {title.lower()} pickup"
        matched = any(expected in str(t.get("name", "")) or expected in str(t.get("value", "")) for t in nodes)
        switch_lines.append(f"{title} {in_ms} {png1_ms} {png2_ms} matched={matched} idle_timeout={to1}")
        log(f"Switch {title}: in={in_ms} png1={png1_ms} png2={png2_ms} matched={matched} idle_timeout={to1}")
        time.sleep(0.3)
    (OUT / "switches.txt").write_text("\n".join(switch_lines) + "\n")

    # 5. Typing quiet vs while 4 colleagues work (1.2s spacing per desktop-speed-measuring.md)
    node = scroll_into_view(lambda ns: find_agent(ns, "Desk"), "Desk for typing")
    tap_node(node)
    time.sleep(0.6)
    press_key_or_name(name="Message", name_contains="Send a follow-up", placeholder_contains="follow-up")
    time.sleep(0.3)
    rune("input", json.dumps([{"type": "type", "text": "Pickup by "}]))
    time.sleep(1.2)

    quiet_lines = []
    for i, ch in enumerate(["1", "6", "0", "0"], 1):
        time.sleep(1.2)
        t0 = time.monotonic()
        rune("input", json.dumps([{"type": "type", "text": ch}]))
        in_ms = int(round((time.monotonic() - t0) * 1000))
        _, to_q = snap_only(f"idle{i}", wait_idle_s=3)
        png_ms = int(round((time.monotonic() - t0) * 1000))
        quiet_lines.append(f"{ch} {in_ms} {png_ms} idle_timeout={to_q}")
        log(f"Quiet key {ch!r}: in={in_ms} png={png_ms}")
    (OUT / "quiet.txt").write_text("\n".join(quiet_lines) + "\n")

    # Verify quiet typed text in composer
    q_nodes = page()
    q_msg = find_node(q_nodes, name="Message") or find_node(q_nodes, placeholder_contains="follow-up")
    timings["quietComposerValue"] = (q_msg or {}).get("value", "")
    log(f"Quiet composer value: {timings['quietComposerValue']!r}")

    busy_agents = ["Pack", "Shipping", "Counter", "Stock"]
    busy_cmd = 'for i in $(seq 1 45); do echo "working step $i $(date +%s%N)"; sleep 0.35; done'
    busy_b64 = base64.b64encode(busy_cmd.encode()).decode()
    for name in busy_agents:
        sid = agent_ids[name]
        msg = f"Run status loop vbe-entry-run:{uuid.uuid4()}:{busy_b64}"
        slot_exec("repos/shop", f"vibest send {sid} -- '{msg}'")
    time.sleep(2.5)
    snap_only("four", wait_idle_s=1)

    busy_lines = []
    for i, ch in enumerate([" ", "U", "T", "C"], 1):
        time.sleep(1.2)
        t0 = time.monotonic()
        rune("input", json.dumps([{"type": "type", "text": ch}]))
        in_ms = int(round((time.monotonic() - t0) * 1000))
        _, to_b = snap_only(f"busy{i}", wait_idle_s=3)
        png_ms = int(round((time.monotonic() - t0) * 1000))
        busy_lines.append(f"{repr(ch) if ch == ' ' else ch} {in_ms} {png_ms} idle_timeout={to_b}")
        log(f"Busy key {ch!r}: in={in_ms} png={png_ms}")
    (OUT / "busy.txt").write_text("\n".join(busy_lines) + "\n")

    b_nodes = page()
    b_msg = find_node(b_nodes, name="Message") or find_node(b_nodes, placeholder_contains="follow-up")
    timings["busyComposerValue"] = (b_msg or {}).get("value", "")
    log(f"Busy composer value: {timings['busyComposerValue']!r}")

    t_ent = time.monotonic()
    rune("input", json.dumps([{"type": "key", "name": "Enter"}]))
    wait_word("UTC", 1, limit=25)
    wait_word("ok", 2, limit=25)
    timings["busyEnterOkMs"] = int(round((time.monotonic() - t_ent) * 1000))
    log(f"Busy Enter -> ok: {timings['busyEnterOkMs']} ms")
    snap_only("sent-busy", wait_idle_s=2)

    for name in busy_agents:
        try:
            wait_exec_complete(agent_ids[name], 2, timeout=45)
        except Exception as e:
            log(f"busy wait {name}: {e}")

    # 6. Active burst: close 89 earlier manifests (2 at a time) + send 530 packing batches to Desk
    desk_id = agent_ids["Desk"]
    Path("/tmp/batches").unlink(missing_ok=True)
    Path("/tmp/closed").unlink(missing_ok=True)
    manifests_done = threading.Event()
    batches_done = threading.Event()
    stop_pacing = threading.Event()
    manifest_errors = []
    batch_errors = []

    def close_one_manifest(idx):
        cmd = f'VIBEST_SESSION_ID={dispatch_id} vibest run --harness pi --worktree {dispatch_id} --title "Manifest {idx}" -- "Manifest {idx}"'
        rc, out, _ = slot_exec("repos/shop", cmd, timeout=60)
        if rc != 0:
            raise RuntimeError(f"manifest {idx} launch failed: {out}")
        sid = re.search(r"ses_[0-9A-Za-z]{26}", out).group(0)
        wait_exec_complete(sid, 1, timeout=45)
        rc2, out2, _ = slot_exec("repos/shop", f"VIBEST_SESSION_ID={dispatch_id} vibest stop {sid}", timeout=30)
        if rc2 != 0:
            raise RuntimeError(f"manifest {idx} stop failed: {out2}")
        with open("/tmp/closed", "a") as f:
            f.write(f"{idx} {sid}\n")

    def run_manifests():
        try:
            with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
                futs = {pool.submit(close_one_manifest, i): i for i in range(1, TARGET_MANIFESTS + 1)}
                for fut in concurrent.futures.as_completed(futs):
                    try:
                        fut.result()
                    except Exception as e:
                        manifest_errors.append((futs[fut], str(e)))
        finally:
            manifests_done.set()
            log(f"Manifests finished (errors={len(manifest_errors)})")

    def run_batches():
        desk_exec = (vibest_result(desk_id) or {}).get("reply", {}).get("executionId", 2)
        for n in range(1, TARGET_BATCHES + 1):
            t_b = time.monotonic()
            try:
                rc, out, _ = slot_exec("repos/shop", f'VIBEST_SESSION_ID={dispatch_id} vibest send {desk_id} -- "Batch {n} packed"', timeout=30)
                if rc != 0:
                    raise RuntimeError(out)
                desk_exec = wait_exec_complete(desk_id, desk_exec + 1, timeout=30)
                with open("/tmp/batches", "a") as f:
                    f.write(f"{n} {desk_exec}\n")
            except Exception as e:
                batch_errors.append((n, str(e)))
            if not stop_pacing.is_set():
                rem = 1.9 - (time.monotonic() - t_b)
                if rem > 0:
                    time.sleep(rem)
        batches_done.set()
        log(f"Batches finished (errors={len(batch_errors)}, exec={desk_exec})")

    t_m = threading.Thread(target=run_manifests, daemon=True)
    t_b = threading.Thread(target=run_batches, daemon=True)
    t_m.start()
    t_b.start()

    time.sleep(90)
    sample_cost("active-start.txt", vp, dp)
    log(f"Sleeping {ACTIVE_WINDOW_S}s for uninterrupted active cost measurement...")
    time.sleep(ACTIVE_WINDOW_S)
    sample_cost("active-end.txt", vp, dp, with_threads=True)
    manifests_done.wait(timeout=420)
    if not batches_done.is_set():
        sample_cost("alone-start.txt", vp, dp)
        time.sleep(75)
        sample_cost("alone-end.txt", vp, dp, with_threads=True)
    stop_pacing.set()
    batches_done.wait(timeout=600)
    timings["manifestErrors"] = len(manifest_errors)
    timings["batchErrors"] = len(batch_errors)
    log(f"All 89 manifests and 530 batches done! errors: manifests={len(manifest_errors)} batches={len(batch_errors)}")

    # 7. 100 sessions in the lists (CLI + UI Earlier + Show more + Manifest 1)
    _, lf_out, _ = slot_exec(
        "repos/shop",
        'vibest ls --stopped --limit 100 > /tmp/list100 && jq -cM ".data | [length, (map(.sessionId)|unique|length), (group_by(.state)[]|[.[0].state,length])]" /tmp/list100',
    )
    (OUT / "list-first.txt").write_text(lf_out)
    log(f"list-first: {lf_out.strip()}")

    _, t_e = press_key_or_name(key="agents-earlier", name_contains="Earlier")
    wait_word("Manifest", 1, limit=25)
    timings["earlierExpandMs"] = int(round((time.monotonic() - t_e) * 1000))
    log(f"Earlier expanded in {timings['earlierExpandMs']} ms")
    snap_only("manifest", wait_idle_s=3)

    show_more_ms = []
    for p_idx in range(1, 7):
        nodes = page()
        if not find_node(nodes, key="agents-more", name="Show more"):
            break
        prev_cnt = sum(1 for t in nodes if "Manifest " in str(t.get("name", "")))
        btn = scroll_into_view(lambda ns: find_node(ns, key="agents-more", name="Show more"), f"agents-more #{p_idx}")
        _, t_m0 = tap_node(btn)
        until(
            lambda ns, prev=prev_cnt: sum(1 for t in ns if "Manifest " in str(t.get("name", ""))) > prev
            or find_node(ns, name="Manifest 1") is not None,
            f"show more {p_idx}",
        )
        ms = int(round((time.monotonic() - t_m0) * 1000))
        show_more_ms.append(ms)
        log(f"Show more #{p_idx}: {ms} ms")
        if p_idx == 1:
            snap_only("page1", wait_idle_s=2)
    timings["showMoreMs"] = show_more_ms

    def find_m1(ns):
        return find_node(ns, name_contains="Manifest 1 ") or find_node(ns, name="Manifest 1")

    m1_node = scroll_into_view(find_m1, "Manifest 1")
    snap_only("page5", wait_idle_s=2)

    _, t_m1 = tap_node(m1_node)
    until(
        lambda ns: any("Manifest 1" in str(t.get("name", "")) and not (t.get("key") or "").startswith("agent-") for t in ns),
        "Manifest 1 chat",
        limit=25,
    )
    timings["earliestOpenMs"] = int(round((time.monotonic() - t_m1) * 1000))
    log(f"Manifest 1 opened in {timings['earliestOpenMs']} ms")
    snap_only("earliest", wait_idle_s=3)
    dump_names("earliest", all_text=True)

    _, m1_check, _ = slot_exec("repos/shop", 'vibest ls --stopped --limit 100 | jq -r \'.data[] | select(.title=="Manifest 1") | .state\'')
    timings["manifest1StateAfterOpen"] = m1_check.strip()
    log(f"Manifest 1 state after open: {m1_check.strip()}")

    # 8. 1,064-message conversation switches: Manifest 1 -> Desk -> Shipping -> Desk
    long_lines = []
    for idx, title in enumerate(["Desk", "Shipping", "Desk"], 1):
        node = scroll_into_view(lambda ns, t=title: find_agent(ns, t), f"long switch {title}")
        in_ms, t0 = tap_node(node)
        _, to_l = snap_only(f"long{idx}", wait_idle_s=3)
        png_ms = int(round((time.monotonic() - t0) * 1000))
        nodes = page()
        has_530 = any("Batch 530 packed" in str(t.get("name", "")) or "Batch 530 packed" in str(t.get("value", "")) for t in nodes)
        long_lines.append(f"{title} {in_ms} {png_ms} has530={has_530} idle_timeout={to_l}")
        log(f"Long switch #{idx} -> {title}: in={in_ms} png={png_ms} has530={has_530}")
        time.sleep(0.4)
    (OUT / "long.txt").write_text("\n".join(long_lines) + "\n")

    # 9. Real PTY terminal check using monotonic clock (immune to NTP steps)
    pty_py = f"""
import json, subprocess, time
desk = {desk_id!r}
def run_timed(cmd):
    t0 = time.monotonic_ns()
    p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, check=True)
    return p.stdout, (time.monotonic_ns() - t0) / 1e6

print("UTC", time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
out, ms = run_timed(["vibest", "ls", "--stopped", "--limit", "100"])
d = json.loads(out)["data"]
by_st = {{}}
for s in d:
    by_st[s["state"]] = by_st.get(s["state"], 0) + 1
print(f"list100 ms {{ms:.1f}} count={{len(d)}} unique={{len({{s['sessionId'] for s in d}})}} states={{by_st}}")

out, ms = run_timed(["vibest", "ls", "--stopped"])
d = json.loads(out)["data"]
by_st = {{}}
for s in d:
    by_st[s["state"]] = by_st.get(s["state"], 0) + 1
print(f"list50 ms {{ms:.1f}} count={{len(d)}} states={{by_st}}")

out, ms = run_timed(["vibest", "result", desk])
rep = json.loads(out).get("reply")
print(f"result ms {{ms:.1f}} reply={{json.dumps(rep)}}")

cursor = None
total_ms = 0.0
ids = set()
roles = {{}}
first3 = []
page_ms = []
for pno in range(1, 50):
    cmd = ["vibest", "api", "experimental.session.message.list", "--session-id", desk]
    if cursor:
        cmd += ["--cursor", cursor]
    out, ms = run_timed(cmd)
    total_ms += ms
    page_ms.append(round(ms, 1))
    obj = json.loads(out)
    rows = obj.get("data", [])
    if pno == 1:
        first3 = [(r.get("role"), (r.get("parts") or [{{}}])[0].get("text", "")[:60]) for r in rows[:3]]
    for r in rows:
        ids.add(r.get("id"))
        roles[r.get("role")] = roles.get(r.get("role"), 0) + 1
    cursor = (obj.get("cursor") or {{}}).get("next")
    if not cursor:
        break
print(f"pages={{len(page_ms)}} page1_ms={{page_ms[0]:.1f}} total_ms={{total_ms:.1f}} unique_ids={{len(ids)}} roles={{roles}}")
print("first3", json.dumps(first3))
print("page_ms", json.dumps(page_ms))
"""
    Path("/tmp/pty-check.py").write_text(pty_py)
    slot_exec("repos/shop", f'script -qec "python3 /tmp/pty-check.py" "{OUT / "terminal.txt"}"', timeout=120)
    log("PTY terminal check completed.")

    # Scroll Agents panel back to top so Dispatch/Desk/Shipping/Manifest 89 are visible during quiet soak (F183 check!)
    scroll_into_view(lambda ns: find_agent(ns, "Dispatch"), "Dispatch top before quiet soak")
    time.sleep(0.5)
    snap_only("still-before", wait_idle_s=2)
    dump_names("still-before", all_text=True)

    # 10. Quiet soak: +0, +3m, +10m, +30m, +60m, +90m (ZERO rune inspect input or capture during soak!)
    t_quiet0 = time.monotonic()
    sample_cost("quiet0.txt", vp, dp, with_threads=True)
    time.sleep(188)
    sample_cost("quiet3min.txt", vp, dp, with_threads=True)

    schedule = [
        (600, "quiet10min.txt", False),
        (1800, "quiet30min.txt", True),
        (3600, "quiet60min.txt", True),
        (QUIET_SOAK_S, "quiet90min.txt", True),
    ]
    for offset_s, fname, with_th in schedule:
        wait_s = min(t_quiet0 + offset_s - time.monotonic(), HARD_STOP_MONO - time.monotonic())
        if wait_s > 0:
            log(f"Quiet soak: waiting {wait_s:.0f}s for {fname}")
            time.sleep(wait_s)
        sample_cost(fname, vp, dp, with_threads=with_th)
        if time.monotonic() >= HARD_STOP_MONO - 5:
            if fname != "quiet90min.txt":
                sample_cost("quiet-final.txt", vp, dp, with_threads=True)
            break

    # Capture still.png and full accessibility text BEFORE stopping desktop (checks F183 #2013 live relative ages!)
    snap_only("still", wait_idle_s=2)
    dump_names("still", all_text=True)

    final_pty = (
        f'set -eu; date -u; vibest ls --stopped --limit 100 | jq -cM ".data | [length,(group_by(.state)[]|[.[0].state,length])]"; '
        f'vibest result {desk_id} | jq -cM .reply'
    )
    Path("/tmp/final-pty.sh").write_text(final_pty + "\n")
    slot_exec("repos/shop", f'script -qec "bash /tmp/final-pty.sh" "{OUT / "final-pty.txt"}"', timeout=60)

    # 11. Close ONLY desktop client, relaunch against running vibestd, measure warm launch
    log(f"Stopping desktop PID {dp} (keeping vibestd PID {vp})...")
    os.kill(dp, signal.SIGTERM)
    for _ in range(50):
        try:
            os.kill(dp, 0)
            time.sleep(0.1)
        except ProcessLookupError:
            break
    time.sleep(1.0)

    t_reopen, reopen_idle_ms = launch_desktop()
    snap_only("reopened", wait_idle_s=0)
    reopen_png_ms = int(round((time.monotonic() - t_reopen) * 1000))
    dump_names("reopened", all_text=True)
    vp2, dp2 = get_pids()
    _, ps_re, _ = sh(["ps", "-p", f"{vp2},{dp2}", "-o", "pid,comm,etimes,rss,vsz,time"])
    reopen_txt = (
        f"{time.strftime('%a %b %d %H:%M:%S UTC %Y', time.gmtime())}\n"
        f"kit idle ms {reopen_idle_ms} / full first picture {reopen_png_ms}\n"
        f"fds: vibestd={fd_count(vp2)} desktop={fd_count(dp2)}\n"
        f"{ps_re.strip()}\n"
    )
    (OUT / "reopen.txt").write_text(reopen_txt)
    timings["reopenIdleMs"] = reopen_idle_ms
    timings["reopenPngMs"] = reopen_png_ms
    timings["vibestdPidAfterReopen"] = vp2
    timings["desktopPidAfterReopen"] = dp2
    log(f"Warm relaunch: idle={reopen_idle_ms} ms, full PNG={reopen_png_ms} ms (vibestd PID {vp}->{vp2})")

    (OUT / "summary.json").write_text(json.dumps(timings, indent=2) + "\n")
    log("Round 45 desktop speed walk completed cleanly!")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        log(f"FATAL ERROR: {e!r}")
        try:
            snap_only("fatal-stuck", wait_idle_s=0)
            dump_names("fatal-stuck", all_text=True)
        except Exception:
            pass
        raise
