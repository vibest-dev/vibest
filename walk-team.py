#!/usr/bin/env python3
"""Round 38 desktop + terminal pottery studio team walk on origin/main (e7ac6bfef)."""
import base64
import json
import os
import re
import subprocess
import sys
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

FORM_KILN = """<a2ui>
surface("main")
$/note = ""
root = Column([
  Text("Compare Cone 5 (1196 C) vs Cone 6 (1222 C) in artifacts/firing-curve.md for recipe Cone6_Stoneware_Satin_Matte_2026_1222C_Hold15Min. Which firing cone should I load for the weekend batch?"),
  TextField("Your note", $/note, placeholder="e.g. hold 15 min at peak", variant="longText"),
  Row([
    Button(Text("Cone 5 (1196 C)"), action=Event("reply", userMessage=formatString("Fire at Cone 5 (1196 C). Note: ${/note}"))),
    Button(Text("Cone 6 (1222 C)"), "primary", action=Event("reply", userMessage=formatString("Fire at Cone 6 (1222 C). Note: ${/note}")))
  ])
])
</a2ui>"""

FORM_DISPLAY = """<a2ui>
surface("main")
$/note = ""
root = Column([
  Text("Should we arrange the stoneware bowls across two long tables or a center island display?"),
  TextField("Layout note", $/note, placeholder="e.g. leave front aisle wide", variant="longText"),
  Row([
    Button(Text("Island display"), action=Event("reply", userMessage=formatString("Use island display. Note: ${/note}"))),
    Button(Text("Two long tables"), "primary", action=Event("reply", userMessage=formatString("Use two long tables. Note: ${/note}")))
  ])
])
</a2ui>"""

timings = {}
notes = []


def log(msg):
    line = f"[{time.strftime('%H:%M:%S', time.gmtime())}] {msg}"
    print(line, flush=True)
    notes.append(line)


def sh(cmd, timeout=120, check=False):
    t0 = time.monotonic()
    p = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=timeout)
    ms = int(round((time.monotonic() - t0) * 1000))
    if check and p.returncode != 0:
        raise RuntimeError(f"cmd failed ({p.returncode}): {cmd}\n{p.stdout[-1500:]}")
    return p.returncode, p.stdout, ms


def slot_exec(subdir, shell_cmd, timeout=120):
    return sh(["bun", str(ROOT / "acceptance/src/main.ts"), "exec", "op", subdir, "sh", "-c", shell_cmd], timeout=timeout)


def pty_run(name, shell_cmd, timeout=120):
    out_file = OUT / f"pty-{name}.txt"
    wrapped = f"stty cols 110; {shell_cmd}"
    rc, out, ms = slot_exec("repos/shop", f"script -qec {json.dumps(wrapped)} {json.dumps(str(out_file))}", timeout=timeout)
    timings[f"pty_{name}_ms"] = ms
    log(f"PTY {name}: rc={rc} ({ms} ms)")
    return rc, out_file.read_text(errors="replace") if out_file.exists() else out, ms


def run_prompt(words, cmd):
    token = f"vbe-entry-run:{uuid.uuid4()}:{base64.b64encode(cmd.encode()).decode()}"
    return f"{words} {token}"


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


def dump_names(label):
    nodes = page()
    lines = []
    for t in nodes:
        role = t.get("role", "")
        name = (t.get("name") or "").replace("\n", " ")[:95]
        key = t.get("key") or ""
        val = (t.get("value") or "").replace("\n", " ")[:60] if isinstance(t.get("value"), str) else ""
        states = ",".join(t.get("states", []))
        dis = " DISABLED" if t.get("disabled") else ""
        b = t.get("bounds")
        bstr = f" [{int(b[0])},{int(b[1])},{int(b[2])}x{int(b[3])}]" if b else ""
        if usable(t) or (role in ("heading", "static-text", "text", "label", "status") and name):
            mark = "*" if usable(t) else " "
            vstr = f' = "{val}"' if val else ""
            lines.append(f"{mark} {role:<12} {name!r}{vstr} key={key} ({states}){dis}{bstr}")
    (OUT / f"names-{label}.txt").write_text("\n".join(lines) + "\n")
    return nodes


def snap(stem, dump=True, wait_idle_s=2):
    file = PICTURES / f"{stem}.png"
    if wait_idle_s > 0:
        try:
            rune("wait", "--idle", "--timeout", str(wait_idle_s), timeout=wait_idle_s + 5)
        except Exception:
            pass
    rune("snap", str(file), timeout=20)
    if dump:
        try:
            dump_names(stem)
        except Exception as e:
            log(f"dump_names({stem}) error: {e}")
    log(f"snapped {stem}")
    return file


def film_start(name):
    try:
        rune("call", "record.start", json.dumps({"path": str(PICTURES / f"{name}.mp4"), "fps": 8, "maxDuration": 300}))
    except Exception as e:
        log(f"film_start({name}) failed: {e}")


def film_stop(name):
    try:
        done, _ = rune("call", "record.stop")
        log(f"film_stop({name}): {done.get('frames', 0) / max(done.get('fps', 1), 1):.1f}s")
    except Exception as e:
        log(f"film_stop({name}) failed: {e}")


def until(pred, what, limit=25):
    end = time.monotonic() + limit
    while True:
        nodes = page()
        res = pred(nodes)
        if res:
            return res, nodes
        if time.monotonic() > end:
            there = [f'{t.get("name","")[:40]}[{t.get("key","")}]' for t in nodes if usable(t)][:45]
            raise TimeoutError(f"Timed out waiting for {what}. Present: {there}")
        time.sleep(0.06)


def wait_text(substr, times=1, limit=25):
    def pred(nodes):
        c = sum(1 for t in nodes if any(substr in str(t.get(k, "")) for k in ("name", "value", "placeholder")))
        return c >= times

    t0 = time.monotonic()
    until(pred, f"text {substr!r} x{times}", limit=limit)
    return int(round((time.monotonic() - t0) * 1000))


def find_node(nodes, *, key=None, name=None, name_contains=None, key_contains=None, role=None, index=0):
    cand = [t for t in nodes if usable(t)]
    if role:
        cand = [t for t in cand if t.get("role") == role]
    if key:
        m = [t for t in cand if t.get("key") == key]
    elif key_contains:
        m = [t for t in cand if key_contains in (t.get("key") or "")]
    elif name:
        m = [t for t in cand if t.get("name") == name]
    elif name_contains:
        m = [t for t in cand if name_contains.lower() in (t.get("name") or "").lower()]
    else:
        m = []
    return m[index] if len(m) > index else None


def tap_node(node):
    role = node.get("role") or ""
    key = node.get("key") or ""
    b = node.get("bounds")
    if b and (key == "input" or "input" in role or not key):
        x, y, w, h = b
        ev = {"type": "tap", "x": x + w / 2, "y": y + h / 2}
    else:
        ev = {"type": "tap", "key": key}
    t0 = time.monotonic()
    rune("input", json.dumps([ev]))
    return int(round((time.monotonic() - t0) * 1000)), t0


def press(*, key=None, name=None, name_contains=None, key_contains=None, role=None, index=0, limit=20):
    node, _ = until(
        lambda ns: find_node(ns, key=key, name=name, name_contains=name_contains, key_contains=key_contains, role=role, index=index),
        f"press key={key} name={name} contains={name_contains} key_contains={key_contains}",
        limit=limit,
    )
    if node.get("disabled"):
        raise RuntimeError(f"Control is disabled: {node.get('name')} [{node.get('key')}]")
    return tap_node(node)


def type_text(text):
    rune("input", json.dumps([{"type": "type", "text": text}]))


def send_key(name):
    rune("input", json.dumps([{"type": "key", "name": name}]))


def vibest_json(args):
    rc, out, ms = slot_exec("repos/shop", f"vibest {args}")
    if rc != 0:
        return None, out, ms
    try:
        return json.loads(out), out, ms
    except Exception:
        return None, out, ms


def wait_exec_done(sid, min_exec=1, timeout=45):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        data, _, _ = vibest_json(f"result {sid}")
        rep = (data or {}).get("reply") or {}
        if (rep.get("executionId") or 0) >= min_exec and rep.get("outcome") == "completed":
            return rep.get("executionId")
        time.sleep(0.2)
    raise TimeoutError(f"session {sid} did not finish exec >= {min_exec}")


def launch_desktop(theme="light"):
    Path(SOCK).unlink(missing_ok=True)
    t0 = time.monotonic()
    logf = open("/tmp/desktop.log", "ab")
    proc = subprocess.Popen(
        [
            "bun",
            str(ROOT / "acceptance/src/main.ts"),
            "exec",
            "op",
            ".",
            str(DESKTOP_BIN),
            "--realtime",
            "--inspect-socket",
            SOCK,
            "--size",
            "1280x800",
            "--scale",
            "2",
            "--theme",
            theme,
        ],
        stdout=logf,
        stderr=subprocess.STDOUT,
        start_new_session=True,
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
        raise RuntimeError("vibest-desktop did not reach idle:\n" + Path("/tmp/desktop.log").read_text(errors="replace")[-2000:])
    return proc, idle_ms


def safe_step(label, fn):
    try:
        fn()
    except Exception as e:
        log(f"STEP FAILED [{label}]: {e}")
        try:
            snap(f"stuck-{label}", dump=True, wait_idle_s=1)
        except Exception:
            pass


def main():
    commit = subprocess.check_output(["git", "log", "-1", "--format=%h %s"], text=True).strip()
    log(f"Round 38 desktop+terminal team walk on main {commit}")
    timings["commit"] = commit
    timings["startedUtc"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())

    # 1. Seed slot
    t_seed = time.monotonic()
    slot_log = open("/tmp/slot.log", "wb")
    slot_proc = subprocess.Popen(["bun", str(ROOT / "setup-slot.ts")], stdout=slot_log, stderr=subprocess.STDOUT, start_new_session=True)
    ready = False
    for _ in range(900):
        if Path("/tmp/slot.log").exists() and "ready (" in Path("/tmp/slot.log").read_text(errors="replace"):
            ready = True
            break
        if slot_proc.poll() is not None:
            break
        time.sleep(0.2)
    if not ready:
        raise RuntimeError("setup-slot.ts failed:\n" + Path("/tmp/slot.log").read_text(errors="replace")[-3000:])
    timings["seedMs"] = int(round((time.monotonic() - t_seed) * 1000))
    PICTURES.mkdir(parents=True, exist_ok=True)
    log(f"Slot ready in {timings['seedMs']} ms")

    # 2. Launch desktop client in light mode (default look)
    desk_proc, idle_ms = launch_desktop("light")
    timings["desktopLaunchMs"] = idle_ms
    log(f"Desktop idle in {idle_ms} ms")
    snap("01-start")

    # 2b. Check Settings -> Machines/Environments -> Connect phone QR & Copy link (#2084, #2085)
    def check_settings_phone_qr():
        press(name_contains="Settings")
        time.sleep(0.4)
        snap("01a-settings-open")
        nodes = page()
        env_tab = find_node(nodes, name_contains="Environments") or find_node(nodes, name_contains="Machines")
        if env_tab:
            tap_node(env_tab)
            time.sleep(0.5)
            snap("01b-settings-environments")
            nodes = page()
            phone_btn = (
                find_node(nodes, name_contains="Connect a phone")
                or find_node(nodes, name_contains="Connect phone")
                or find_node(nodes, name_contains="Phone")
                or find_node(nodes, name_contains="QR")
            )
            if phone_btn:
                _, t0 = tap_node(phone_btn)
                time.sleep(1.5)
                timings["phoneQrOpenMs"] = int(round((time.monotonic() - t0) * 1000))
                snap("01c-settings-phone-qr")
                # Check Copy link button if present
                copy_btn = find_node(page(), name_contains="Copy link")
                if copy_btn:
                    tap_node(copy_btn)
                    time.sleep(0.4)
                    snap("01d-settings-phone-qr-copied")
        # Close settings via Escape or Back
        send_key("Escape")
        time.sleep(0.3)
        send_key("Escape")
        time.sleep(0.3)

    safe_step("settings-phone-qr", check_settings_phone_qr)

    film_start("part1-team-overview")

    # 3. Start Studio Lead from a real PTY terminal
    _, out_lead, _ = pty_run(
        "01-lead-launch",
        'time vibest api session.launch --harness pi --runtime hc --title "Studio Lead" --prompt "Lead the January pottery open-studio preparations."',
    )
    m = re.search(r"ses_[0-9A-Za-z]{26}", out_lead)
    if not m:
        raise RuntimeError(f"Could not find lead session ID in: {out_lead}")
    lead_id = m.group(0)
    timings["leadId"] = lead_id
    wait_exec_done(lead_id, 1, timeout=45)
    log(f"Studio Lead ready: {lead_id}")

    # Open Studio Lead in desktop, check Terminal and Chat
    safe_step("open-lead", lambda: (
        press(name_contains="Studio Lead"),
        wait_text("Show chat", limit=15),
        snap("02-lead-terminal"),
        press(name="Show chat"),
        wait_text("Lead the January pottery", limit=15),
        snap("02b-lead-chat"),
    ))

    # 4. Studio Lead splits work from terminal: I-8, I-9, I-10, Display Desk, Kiln (--with Display Desk),
    # firing-curve.md artifact for #2081 "To look at", unquoted --title Kiln + quoted --title "Display Desk" for #2073 F217!
    Path("/tmp/form-kiln.a2ui").write_text(FORM_KILN)
    Path("/tmp/form-display.a2ui").write_text(FORM_DISPLAY)

    # Create artifacts/firing-curve.md inside the shop project folder so #2081 "To look at" finds a real file!
    slot_exec(
        "repos/shop",
        'mkdir -p artifacts && printf "# Stoneware Firing Curve\\n\\n| Cone | Peak | Hold |\\n| --- | --- | --- |\\n| Cone 5 | 1196 C | 10 min |\\n| Cone 6 | 1222 C | 15 min |\\n" > artifacts/firing-curve.md',
    )

    kiln_open_form_cmd = (
        'mkdir -p artifacts && cp -f "$(git rev-parse --git-common-dir)/../artifacts/firing-curve.md" artifacts/firing-curve.md 2>/dev/null || true; '
        'vibest attention open "How hot for the weekend stoneware firing?" --issue 8 --ui /tmp/form-kiln.a2ui && '
        'vibest automation create "Kiln self-check" "Verify kiln thermocouple calibration before ramp." --at "in 3 minutes"'
    )
    display_open_form_cmd = 'vibest attention open "Which table layout for the stoneware bowls?" --issue 9 --ui /tmp/form-display.a2ui'

    kiln_prompt = run_prompt("Check stoneware firing cone with the owner in Attention.", kiln_open_form_cmd)
    display_prompt = run_prompt("Check table layout for the stoneware bowls in Attention.", display_open_form_cmd)

    split_cmd = " && ".join([
        'vibest issue create "Confirm stoneware glaze cone and firing curve" --status in_progress > /tmp/i8.json',
        'vibest issue create "Prepare open-studio shelf price cards" --status in_progress > /tmp/i9.json',
        'vibest issue create "Sign off January open-studio checklist" --status in_progress > /tmp/i10.json',
        f'vibest run --harness pi --title "Display Desk" --issue 9 -- {json.dumps(display_prompt)} > /tmp/display.json',
        f'vibest run --harness pi --title Kiln --issue 8 --with "$(jq -r .sessionId /tmp/display.json)" -- {json.dumps(kiln_prompt)} > /tmp/kiln.json',
        f'vibest issue update 10 --add-session {lead_id} --add-session "$(jq -r .sessionId /tmp/kiln.json)" --add-session "$(jq -r .sessionId /tmp/display.json)" > /tmp/i10-linked.json',
    ])
    lead_split_msg = run_prompt("Split the January open-studio prep between Kiln and Display Desk.", split_cmd)
    pty_run("02-split-send", f'time vibest send {lead_id} -- {json.dumps(lead_split_msg)}')
    wait_exec_done(lead_id, 2, timeout=60)

    display_id = json.loads(Path("/tmp/display.json").read_text())["sessionId"]
    kiln_id = json.loads(Path("/tmp/kiln.json").read_text())["sessionId"]
    timings["displayId"] = display_id
    timings["kilnId"] = kiln_id
    wait_exec_done(display_id, 1, timeout=45)
    wait_exec_done(kiln_id, 1, timeout=45)
    split_done_ts = time.monotonic()
    log(f"Team split ready: Kiln={kiln_id}, Display Desk={display_id}")

    pty_run("03-team-state", 'vibest ls | jq -c ".data[]|[.title,.state,.needs,.execution.outcome]"; vibest attention ls | jq -c ".data[]|[.summary,.issueId,.sessionId]"')

    # Expand Studio Lead's steps in Chat to verify F217 (#2073: unquoted --title Kiln vs quoted --title "Display Desk")
    def inspect_lead_steps():
        press(name_contains="Studio Lead")
        time.sleep(0.5)
        nodes = page()
        step_btn = find_node(nodes, name_contains="step")
        if step_btn:
            tap_node(step_btn)
            time.sleep(0.4)
        snap("02c-lead-steps-expanded")

    safe_step("lead-steps-expanded", inspect_lead_steps)

    # Inspect Agents, Overview inline Attention (#2081 To look at + F188 no bare check), Global Attention
    def inspect_agents_and_overview():
        _, t0 = press(name_contains="Agents")
        wait_text("Kiln", limit=15)
        timings["agentsVisibleMs"] = int(round((time.monotonic() - t0) * 1000))
        snap("03-agents")

        _, t0 = press(name_contains="Overview")
        wait_text("How hot for the weekend", limit=15)
        timings["overviewInlineAttentionMs"] = int(round((time.monotonic() - t0) * 1000))
        snap("04-overview-inline-attention")

        _, t0 = press(name_contains="How hot for the weekend")
        wait_text("Cone 6", limit=15)
        timings["overviewUnfoldMs"] = int(round((time.monotonic() - t0) * 1000))
        snap("05-overview-unfolded")

        # Type draft note inside Overview inline Attention
        press(name_contains="Your note")
        type_text("Hold 15 min at peak, keep front shelf clear")
        time.sleep(0.3)
        snap("05b-overview-draft-typed")

        # Also check Global Attention carries the same draft & inspect F188 / F195
        press(key="attention")
        wait_text("How hot for the weekend", limit=15)
        press(name_contains="How hot for the weekend")
        wait_text("Cone 6", limit=15)
        snap("06-global-attention")
        # Also inspect unasked docs item ("No agent asked this", F195)
        if find_node(page(), name_contains="Review docs"):
            press(name_contains="Review docs")
            time.sleep(0.4)
            snap("06b-global-attention-docs")

    safe_step("agents-and-overview", inspect_agents_and_overview)

    # 5. Schedule automations BEFORE restart:
    # (a) User-created automation targeting Studio Lead (due in 3 min)
    # (b) Studio Lead automation targeting Kiln (due in 18 min, stays pending for Pause/Resume/Open session!)
    # (c) Kiln self-check was already created by Kiln above (due in 3 min, tests F165 when it delivers!)
    pty_run(
        "04-user-auto",
        f'time vibest automation create "Studio cross-check" "Cross-check glaze.txt and prices.txt match Cone 6." --at "in 3 minutes" --send-to {lead_id}',
    )
    auto_kiln_cmd = f'vibest automation create "Kiln temp check" "Check cone 6 soak temperature." --at "in 18 minutes" --send-to {kiln_id}'
    pty_run("04b-lead-auto", f'time vibest send {lead_id} -- {json.dumps(run_prompt("Schedule Kiln temp check.", auto_kiln_cmd))}')
    wait_exec_done(lead_id, 3, timeout=45)

    def inspect_automations_before():
        press(key="automation")
        wait_text("Studio cross-check", limit=15)
        snap("07-automation-list")

        # User-created automation -> Studio Lead: check F186 (Open session present?) & F196 copy!
        press(name_contains="Studio cross-check")
        wait_text("Pause", limit=10)
        snap("07b-automation-to-lead")
        if find_node(page(), name="Open session"):
            press(name="Open session")
            time.sleep(0.5)
            snap("07b2-open-session-user-auto")
            press(key="automation")
            wait_text("Kiln temp check", limit=15)

        # Agent-created automation -> Kiln: check F186 (Open session opens Kiln, not Studio Lead!)
        press(name_contains="Kiln temp check")
        wait_text("Pause", limit=10)
        snap("07c-automation-to-kiln")

        # Pause then Resume
        _, t0 = press(name="Pause")
        wait_text("Resume", limit=10)
        timings["automationPauseMs"] = int(round((time.monotonic() - t0) * 1000))
        snap("07d-automation-paused")
        _, t0 = press(name="Resume")
        wait_text("Pause", limit=10)
        timings["automationResumeMs"] = int(round((time.monotonic() - t0) * 1000))
        snap("07e-automation-resumed")

        if find_node(page(), name="Open session"):
            press(name="Open session")
            time.sleep(0.5)
            snap("07f-automation-open-kiln")

    safe_step("automations-before", inspect_automations_before)

    # Check Issues -> Done filter (verify F168 #1970: explicit Done filter unfolds Drop legacy API directly!)
    def check_issues_done_filter():
        press(name_contains="Studio Lead")
        press(key="tab-issues")
        wait_text("Confirm stoneware glaze", limit=15)
        snap("07g-issues-list")
        done_btn = find_node(page(), name="Done") or find_node(page(), name_contains="Done")
        if done_btn:
            tap_node(done_btn)
            time.sleep(0.4)
            snap("07h-issues-done-filter")
            all_btn = find_node(page(), name="All") or find_node(page(), name="Open")
            if all_btn:
                tap_node(all_btn)
                time.sleep(0.3)

    safe_step("issues-done-filter", check_issues_done_filter)

    # Return to shop -> ensure Kiln & Display Desk are >= 68s old (showing 1m) before restart to verify F185!
    def return_to_overview_before_restart():
        press(name_contains="Studio Lead")
        press(key="tab-overview")
        wait_text("How hot for the weekend", limit=15)
        nodes = page()
        if not any("Cone 6" in str(n.get("name", "")) for n in nodes):
            press(name_contains="How hot for the weekend")
            wait_text("Cone 6", limit=15)
        elapsed = time.monotonic() - split_done_ts
        if elapsed < 68:
            wait_s = 68 - elapsed
            log(f"Waiting {wait_s:.1f}s so Kiln and Display Desk age to 1m before restart...")
            time.sleep(wait_s)
        press(key="tab-agents")
        time.sleep(0.4)
        snap("08a-agents-before-restart")
        press(key="tab-overview")
        time.sleep(0.4)
        snap("08-before-restart")

    safe_step("return-overview-before-restart", return_to_overview_before_restart)
    film_stop("part1-team-overview")

    # 6. Restart vibestd in a real PTY while Attention is open (with draft) & Automations are pending!
    film_start("part2-restart-answer")
    restart_proc = subprocess.Popen(
        [
            "bun",
            str(ROOT / "acceptance/src/main.ts"),
            "exec",
            "op",
            "repos/shop",
            "sh",
            "-c",
            'script -qec \'stty cols 110; time vibest server restart --yes; vibest ls | jq -c ".data[]|[.title,.state,.needs,.activeAt]"; vibest attention ls | jq -c ".data[]|[.summary,.issueId]"; vibest automation ls | jq -c ".data[]|[.name,.status,.runCount]"\' '
            + json.dumps(str(OUT / "pty-05-restart.txt")),
        ],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    time.sleep(0.55)
    snap("08b-during-restart", dump=False, wait_idle_s=0)
    restart_out, _ = restart_proc.communicate(timeout=60)
    log(f"Restart PTY rc={restart_proc.returncode}")
    time.sleep(4.5)
    snap("09-after-restart-overview")
    safe_step("agents-after-restart", lambda: (
        press(key="tab-agents"),
        time.sleep(0.4),
        snap("09a-agents-after-restart"),
        press(key="tab-overview"),
        time.sleep(0.4),
    ))

    # 7. Answer both open Attention items AFTER restart!
    def answer_after_restart():
        nodes = page()
        if not any("Cone 6" in str(n.get("name", "")) for n in nodes):
            log("Note: Attention form collapsed after restart, unfolding again")
            press(name_contains="How hot for the weekend")
            wait_text("Cone 6", limit=15)
            snap("09b-after-restart-reopened")
        note_nodes = [n for n in page() if "Your note" in str(n.get("name", "")) or "Hold 15 min" in str(n.get("value", ""))]
        log(f"Post-restart note nodes: {[(n.get('name'), n.get('value')) for n in note_nodes]}")
        _, t0 = press(name="Cone 6 (1222 C)")
        until(lambda ns: not any("How hot for the weekend" in str(n.get("name", "")) for n in ns), "kiln item cleared", limit=20)
        timings["overviewAnswerMs"] = int(round((time.monotonic() - t0) * 1000))
        snap("10-overview-after-first-answer")

        press(key="attention")
        wait_text("Which table layout", limit=15)
        press(name_contains="Which table layout")
        wait_text("Two long tables", limit=15)
        press(name_contains="Layout note")
        type_text("Leave front aisle wide")
        time.sleep(0.2)
        snap("10b-global-second-typed")
        _, t0 = press(name="Two long tables")
        until(lambda ns: not any("Which table layout" in str(n.get("name", "")) for n in ns), "display item cleared", limit=20)
        timings["globalAnswerMs"] = int(round((time.monotonic() - t0) * 1000))
        snap("11-global-after-second-answer")

    safe_step("answer-after-restart", answer_after_restart)
    safe_step("wait-kiln-answer", lambda: wait_exec_done(kiln_id, 2, timeout=45))
    safe_step("wait-display-answer", lambda: wait_exec_done(display_id, 2, timeout=45))
    pty_run("06-after-answers", f'vibest result {kiln_id} | jq -c .reply; vibest result {display_id} | jq -c .reply')

    # 8. Peer handoff after restart: Studio Lead -> Kiln -> Display Desk -> Studio Lead + proof files on I-10!
    proj_id = json.loads(Path("/tmp/i10.json").read_text())["projectId"]
    art_dir = f"$VIBEST_HOME/projects/{proj_id}/artifacts"

    display_hop_cmd = " && ".join([
        'printf "Stoneware bowls (Cone 6): $28\\nTwo long tables, front aisle wide\\n" > prices.txt',
        f'mkdir -p "{art_dir}" && printf "# Display Layout Proof\\n\\n- Bowls: Cone 6 stoneware ($28)\\n- Layout: two long tables, front aisle wide\\n" > "{art_dir}/display-proof.md"',
        'vibest issue update 9 --status in_review',
        'vibest issue update 10 --add-artifact artifacts/display-proof.md',
        f'vibest send {lead_id} -- "Price cards updated for Cone 6 on two long tables. Both Kiln and Display Desk agree and proofs are attached to I-10."',
    ])
    display_hop_msg = run_prompt("Confirmed Cone 6 and two long tables. Update prices and report to Studio Lead.", display_hop_cmd)

    kiln_hop_cmd = " && ".join([
        'printf "Cone 6 (1222 C)\\nHold 15 min at peak, front shelf clear\\n" > glaze.txt',
        f'mkdir -p "{art_dir}" && printf "# Kiln Firing Proof\\n\\n- Cone: 6 (1222 C)\\n- Hold: 15 min at peak\\n" > "{art_dir}/kiln-proof.md"',
        'vibest issue update 8 --status in_review',
        'vibest issue update 10 --add-artifact artifacts/kiln-proof.md',
        f'vibest send {display_id} -- {json.dumps(display_hop_msg)}',
    ])
    kiln_hop_msg = run_prompt("Write kiln schedule and hand off directly to Display Desk.", kiln_hop_cmd)

    lead_before = ((vibest_json(f"result {lead_id}")[0] or {}).get("reply") or {}).get("executionId") or 0
    lead_hop_cmd = f'vibest send {kiln_id} -- {json.dumps(kiln_hop_msg)}'
    t_hop = time.monotonic()
    pty_run("07-three-hop-send", f'time vibest send {lead_id} -- {json.dumps(run_prompt("Finalise firing and display sheets via Kiln -> Display Desk -> Studio Lead.", lead_hop_cmd))}')
    safe_step("wait-hop-kiln", lambda: wait_exec_done(kiln_id, 3, timeout=30))
    safe_step("wait-hop-display", lambda: wait_exec_done(display_id, 3, timeout=30))
    try:
        wait_exec_done(lead_id, lead_before + 2, timeout=15)
        timings["threeHopMs"] = int(round((time.monotonic() - t_hop) * 1000))
        log(f"3-hop handoff finished in {timings['threeHopMs']} ms")
    except Exception as e:
        timings["leadReplyArrivedWithin15s"] = False
        log(f"Lead did NOT receive Display Desk reply within 15s (expected under S100 quiet window): {e}")

    # Trace sender links between Display Desk and Kiln in Chat!
    def trace_handoff_links():
        press(name_contains="Studio Lead")
        time.sleep(0.5)
        snap("12-lead-chat-handoff")
        press(key="tab-agents")
        time.sleep(0.4)
        press(name_contains="Display Desk")
        time.sleep(0.6)
        if find_node(page(), name="Show chat"):
            press(name="Show chat")
            time.sleep(0.5)
        snap("13-display-chat")
        open_kiln = find_node(page(), name_contains="Open Kiln")
        if open_kiln:
            tap_node(open_kiln)
            time.sleep(0.6)
            if find_node(page(), name="Show chat"):
                press(name="Show chat")
                time.sleep(0.5)
            snap("14-kiln-from-sender-link")

    safe_step("trace-handoff-links", trace_handoff_links)
    film_stop("part2-restart-answer")

    # 9. Wait for pre-restart automations ("Studio cross-check" and "Kiln self-check") to fire once after restart!
    film_start("part3-review-archive")
    auto_deadline = time.monotonic() + 140
    fired_both = False
    while time.monotonic() < auto_deadline:
        data, _, _ = vibest_json("automation ls")
        rows = (data or {}).get("data") or []
        by_name = {r.get("name"): r for r in rows}
        r1 = by_name.get("Studio cross-check")
        r2 = by_name.get("Kiln self-check")
        if r1 and r2 and (r1.get("runCount") or 0) >= 1 and (r2.get("runCount") or 0) >= 1:
            fired_both = True
            break
        time.sleep(2.0)
    timings["automationsFiredAfterRestart"] = fired_both
    log(f"Pre-restart automations fired: {fired_both}")
    pty_run("08-automations-fired", 'vibest automation ls | jq -c ".data[]|[.name,.status,.runCount,.lastOutcome,.nextDueAt]"')
    time.sleep(2.5)

    def inspect_fired_automations_and_kiln_self_check():
        press(key="automation")
        time.sleep(0.6)
        snap("19-automation-after-fired")
        press(name_contains="Studio cross-check")
        time.sleep(0.5)
        snap("19b-automation-cross-check-detail")
        press(name_contains="Kiln self-check")
        time.sleep(0.5)
        snap("19c-automation-kiln-self-check-detail")
        # Press Open session on finished Kiln self-check -> check Kiln's chat for F165 (#1935: no self-link!)
        if find_node(page(), name="Open session"):
            press(name="Open session")
            time.sleep(0.6)
            if find_node(page(), name="Show chat"):
                press(name="Show chat")
                time.sleep(0.5)
            snap("19d-kiln-chat-after-self-check")
        # Also inspect Studio Lead chat after Studio cross-check fired
        press(name_contains="Studio Lead")
        time.sleep(0.5)
        snap("20-lead-chat-after-automations")

    safe_step("fired-automations", inspect_fired_automations_and_kiln_self_check)

    # 10. Overview Ready to review, I-10 with 2 proof files, stop Display Desk, inspect stopped history, resume, close & archive!
    def inspect_overview_and_issues():
        press(name_contains="Studio Lead")
        press(key="tab-overview")
        time.sleep(0.5)
        snap("15-overview-ready-to-review")
        press(key="tab-issues")
        wait_text("Sign off January", limit=15)
        snap("16-issues-list")
        _, t0 = press(name_contains="Sign off January")
        wait_text("kiln-proof.md", limit=15)
        timings["issue10OpenMs"] = int(round((time.monotonic() - t0) * 1000))
        snap("17-issue-10-proofs")

    safe_step("overview-and-issues", inspect_overview_and_issues)

    # Stop Display Desk from terminal -> check ended section on I-10 -> open history without restarting -> resume via Chat!
    pty_run("09-stop-display", f'time vibest stop {display_id}; vibest ls | jq -c ".data[]|[.title,.state]"')

    def stop_resume():
        press(name_contains="Studio Lead")
        press(key="tab-issues")
        wait_text("Sign off January", limit=15)
        press(name_contains="Sign off January")
        time.sleep(0.6)
        snap("21-issue-10-display-stopped")
        ended_btn = find_node(page(), name_contains="ended")
        if ended_btn:
            tap_node(ended_btn)
            time.sleep(0.4)
            snap("21b-issue-10-ended-unfolded")
        disp_btn = find_node(page(), name_contains="Display Desk")
        if disp_btn:
            tap_node(disp_btn)
            time.sleep(0.6)
            if find_node(page(), name="Show chat"):
                press(name="Show chat")
                time.sleep(0.4)
            snap("21c-display-stopped-history")
            pty_run("09b-display-still-stopped", f'vibest ls --stopped | jq -c ".data[]|select(.sessionId==\\"{display_id}\\")|[.title,.state]"')
            msg_field = find_node(page(), name_contains="Message")
            if msg_field:
                tap_node(msg_field)
                type_text("Confirm shelf cards are printed.")
                time.sleep(0.2)
                send_key("Enter")
                wait_exec_done(display_id, 4, timeout=45)
                time.sleep(0.6)
                snap("22-display-resumed")

    safe_step("stop-resume", stop_resume)

    # Close I-8, I-9, I-10 and archive Kiln and Display Desk via Studio Lead!
    archive_cmd = " && ".join([
        "vibest issue update 8 --status done",
        "vibest issue update 9 --status done",
        "vibest issue update 10 --status done",
        f"vibest archive {kiln_id} --yes",
        f"vibest archive {display_id} --yes",
    ])
    pty_run("10-close-archive", f'time vibest send {lead_id} -- {json.dumps(run_prompt("Close completed issues and archive Kiln and Display Desk.", archive_cmd))}')
    safe_step("wait-archive", lambda: wait_exec_done(lead_id, 5, timeout=45))
    time.sleep(1.0)

    def verify_archived_and_clean():
        press(name_contains="Studio Lead")
        press(key="tab-issues")
        time.sleep(0.5)
        done_btn = find_node(page(), name="Done") or find_node(page(), name_contains="Done")
        if done_btn:
            tap_node(done_btn)
            time.sleep(0.5)
            snap("23-issues-done-after-close")
            if find_node(page(), name_contains="Sign off January"):
                press(name_contains="Sign off January")
                time.sleep(0.5)
                snap("23b-issue-10-archived-agents")
        press(key="tab-overview")
        time.sleep(0.5)
        snap("24-final-overview")

    safe_step("verify-archived", verify_archived_and_clean)
    film_stop("part3-review-archive")

    pty_run(
        "11-final",
        'vibest ls --stopped | jq -c ".data[]|[.title,.state]"; '
        'vibest issue ls | jq -c ".data[]|[.number,.status,.title]"; '
        'vibest attention ls | jq -c ".data[]|[.summary,.projectId]"; '
        'vibest automation ls | jq -c ".data[]|[.name,.status,.runCount]"; '
        'git for-each-ref refs/vibest/',
    )

    # Dark-mode relaunch
    desk_proc.terminate()
    try:
        desk_proc.wait(timeout=10)
    except Exception:
        desk_proc.kill()
    time.sleep(0.5)
    desk_dark, dark_ms = launch_desktop("dark")
    timings["darkRelaunchMs"] = dark_ms
    snap("25-dark-relaunch")
    desk_dark.terminate()
    try:
        desk_dark.wait(timeout=10)
    except Exception:
        desk_dark.kill()

    (OUT / "timings.json").write_text(json.dumps(timings, indent=2) + "\n")
    (OUT / "notes.txt").write_text("\n".join(notes) + "\n")
    log("DONE Round 38 desktop+terminal team walk.")
    slot_proc.terminate()


if __name__ == "__main__":
    main()
