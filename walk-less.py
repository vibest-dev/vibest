#!/usr/bin/env python3
"""Round 32 less-is-more walk: every page, menu, setting, command, and text (desktop + CLI)."""
import base64
import json
import re
import subprocess
import time
import uuid
from pathlib import Path

ROOT = Path.cwd()
WORK = Path("/tmp/dg/op/work")
PICTURES = WORK / "pictures"
OUT = ROOT / "walk-out"
CLI_HELP_DIR = OUT / "cli-help"
SOCK = "/tmp/desktop.sock"
DESKTOP_BIN = ROOT / "packages/desktop/target/debug/vibest-desktop"
OUT.mkdir(parents=True, exist_ok=True)
CLI_HELP_DIR.mkdir(parents=True, exist_ok=True)

FORM_PAPER = """<a2ui>
surface("main")
$/note = ""
root = Column([
  Text("Should we print the weekend flyers on matte cream or gloss white?"),
  TextField("Optional note", $/note, placeholder="e.g. 200 copies for Saturday", variant="longText"),
  Row([
    Button(Text("Matte cream"), action=Event("reply", userMessage=formatString("Matte cream. Note: ${/note}"))),
    Button(Text("Gloss white"), "primary", action=Event("reply", userMessage=formatString("Gloss white. Note: ${/note}")))
  ])
])
</a2ui>"""

ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[a-zA-Z]|\x1b\][^\x07]*\x07|\r")
timings = {}
notes = []


def strip_ansi(text):
    return ANSI_RE.sub("", text)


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


def pty_run(name, shell_cmd, timeout=60):
    out_file = OUT / f"pty-{name}.txt"
    wrapped = f"stty cols 110; {shell_cmd}"
    rc, out, ms = slot_exec("repos/shop", f"script -qec {json.dumps(wrapped)} {json.dumps(str(out_file))}", timeout=timeout)
    txt = strip_ansi(out_file.read_text(errors="replace")) if out_file.exists() else strip_ansi(out)
    out_file.write_text(txt)
    timings[f"pty_{name}_ms"] = ms
    log(f"PTY {name}: rc={rc} len={len(txt.splitlines())} ({ms} ms)")
    return rc, txt, ms


def run_prompt(words, cmd):
    token = f"vbe-entry-run:{uuid.uuid4()}:{base64.b64encode(cmd.encode()).decode()}"
    return f"{words} {token}"


def rune(command, *args, timeout=20):
    rc, out, ms = sh(["rune", "inspect", command, "--socket", SOCK, "--compact", *args], timeout=timeout)
    if rc != 0:
        raise RuntimeError(f"rune inspect {command} failed: {out.strip()}")
    return json.loads(out), ms


def send_events(events):
    t0 = time.monotonic()
    rune("input", json.dumps(events))
    return int(round((time.monotonic() - t0) * 1000)), t0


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
        name = (t.get("name") or "").replace("\n", " ")[:120]
        key = t.get("key") or ""
        val = (t.get("value") or "").replace("\n", " ")[:80] if isinstance(t.get("value"), str) else ""
        ph = (t.get("placeholder") or "").replace("\n", " ")[:60] if isinstance(t.get("placeholder"), str) else ""
        states = ",".join(t.get("states", []))
        dis = " DISABLED" if t.get("disabled") else ""
        b = t.get("bounds")
        bstr = f" [{int(b[0])},{int(b[1])},{int(b[2])}x{int(b[3])}]" if b else ""
        if usable(t) or (role in ("heading", "static-text", "text", "label", "status", "menu-item", "menuitem", "tab") and (name or val or ph)):
            mark = "*" if usable(t) else " "
            vstr = f' = "{val}"' if val else ""
            pstr = f' ph="{ph}"' if ph else ""
            lines.append(f"{mark} {role:<12} {name!r}{vstr}{pstr} key={key} ({states}){dis}{bstr}")
    (OUT / f"names-{label}.txt").write_text("\n".join(lines) + "\n")
    return nodes


def snap(stem, dump=True, wait_idle_s=2):
    file = PICTURES / f"{stem}.png"
    if file.exists():
        stem = f"{stem}-{int(time.time())}"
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


def until(pred, what, limit=20):
    end = time.monotonic() + limit
    while True:
        nodes = page()
        res = pred(nodes)
        if res:
            return res, nodes
        if time.monotonic() > end:
            there = [f'{t.get("name","")[:35]}[{t.get("key","")}]' for t in nodes if usable(t)][:35]
            raise TimeoutError(f"Timed out waiting for {what}. Present: {there}")
        time.sleep(0.08)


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
    return send_events([ev])


def right_click_node(node):
    b = node.get("bounds")
    if b:
        x, y, w, h = b
        return send_events([{"type": "secondary-click", "x": x + min(w / 2, 60), "y": y + h / 2}])
    key = node.get("key") or ""
    return send_events([{"type": "secondary-click", "key": key}])


def press(*, key=None, name=None, name_contains=None, key_contains=None, role=None, index=0, limit=12):
    node, _ = until(
        lambda ns: find_node(ns, key=key, name=name, name_contains=name_contains, key_contains=key_contains, role=role, index=index),
        f"press key={key} name={name} contains={name_contains} key_contains={key_contains}",
        limit=limit,
    )
    if node.get("disabled"):
        raise RuntimeError(f"Control is disabled: {node.get('name')} [{node.get('key')}]")
    return tap_node(node)


def esc():
    send_events([{"type": "key", "name": "Escape"}])
    time.sleep(0.25)


def type_text(text):
    send_events([{"type": "type", "text": text}])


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
        time.sleep(0.25)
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


def slugify(text):
    s = re.sub(r"[^a-z0-9]+", "-", (text or "item").lower()).strip("-")
    return s[:28] or "item"


def parse_help_commands(help_text):
    """Extract command names from standard Cobra/Vibest --help sections."""
    cmds = []
    in_section = False
    for raw in help_text.splitlines():
        line = raw.rstrip()
        if re.match(r"^(Available Commands|Commands|Subcommands|Core commands|Project|Management|.*Commands):", line.strip()):
            in_section = True
            continue
        if in_section:
            if not line.strip():
                continue
            if re.match(r"^(Flags|Global Flags|Usage|Options|Examples|Learn More|Additional help):", line.strip()):
                in_section = False
                continue
            m = re.match(r"^\s{2,}([a-z][a-z0-9_-]*)\s{2,}", line)
            if m:
                c = m.group(1)
                if c not in cmds and c not in ("help", "completion"):
                    cmds.append(c)
    return cmds


def run_cli_audit(lead_id):
    log("Starting CLI help and output audit...")
    summary = []

    def save_help(path_parts):
        slug = "-".join(path_parts) if path_parts else "root"
        cmd = "vibest " + " ".join(path_parts + ["--help"]) if path_parts else "vibest --help"
        cmd_str = f"stty cols 110; {cmd}"
        rc, out, ms = slot_exec("repos/shop", f"script -qec {json.dumps(cmd_str)} /dev/null", timeout=30)
        txt = strip_ansi(out)
        (CLI_HELP_DIR / f"{slug}.txt").write_text(txt)
        lines = txt.splitlines()
        usage_line = next((i + 1 for i, l in enumerate(lines) if l.strip().startswith("Usage:") or "vibest " in l and l.strip().startswith("Usage")), None)
        entry = {
            "command": "vibest " + " ".join(path_parts) if path_parts else "vibest",
            "rc": rc,
            "lines": len(lines),
            "usageLine": usage_line,
            "firstLine": next((l.strip() for l in lines if l.strip()), "")[:120],
            "ms": ms,
        }
        summary.append(entry)
        return txt

    root_help = save_help([])
    pty_run("cli-version", "vibest --version")
    top_cmds = parse_help_commands(root_help)
    log(f"Top-level commands parsed ({len(top_cmds)}): {top_cmds}")

    groups_to_recurse = {
        "project", "issue", "attention", "automation", "environment", "config",
        "server", "mcp", "harness", "device", "session", "plugin", "skill", "workspace",
        "remote", "agent", "result", "read", "send", "run",
    }
    for cmd in top_cmds:
        htxt = save_help([cmd])
        if cmd in groups_to_recurse:
            subs = parse_help_commands(htxt)
            for sub in subs:
                save_help([cmd, sub])

    # Run a comprehensive set of daily read-only commands in PTYs
    daily = [
        ("ls", "vibest ls"),
        ("ls-stopped", "vibest ls --stopped"),
        ("ls-all", "vibest ls --all"),
        ("project-ls", "vibest project ls"),
        ("issue-ls", "vibest issue ls"),
        ("issue-get-1", "vibest issue get 1"),
        ("attention-ls", "vibest attention ls"),
        ("attention-ls-all", "vibest attention ls --all"),
        ("automation-ls", "vibest automation ls"),
        ("environment-ls", "vibest environment ls"),
        ("config-ls", "vibest config ls || vibest config get || vibest config"),
        ("doctor", "vibest doctor || true"),
        ("result-lead", f"vibest result {lead_id}"),
        ("read-lead", f"vibest read {lead_id}"),
        ("harness-ls", "vibest harness ls || true"),
        ("device-ls", "vibest device ls || true"),
        ("skill-ls", "vibest skill ls || true"),
        ("plugin-ls", "vibest plugin ls || true"),
        ("mcp-ls", "vibest mcp ls || true"),
    ]
    for name, c in daily:
        pty_run(name, c, timeout=30)

    (OUT / "cli-audit.json").write_text(json.dumps(summary, indent=2) + "\n")
    log(f"CLI audit complete: {len(summary)} help pages captured")


def main():
    commit = subprocess.check_output(["git", "log", "-1", "--format=%h %s"], text=True).strip()
    log(f"Round 32 less-is-more walk on main {commit}")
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

    # 2. Launch desktop client (light mode)
    desk_proc, idle_ms = launch_desktop("light")
    timings["desktopLaunchMs"] = idle_ms
    log(f"Desktop idle in {idle_ms} ms")
    snap("01-landing")

    # 3. Inspect sidebar menus BEFORE launching live team
    def walk_sidebar_menus():
        nodes = page()
        # Project '+' button next to shop
        plus_shop = find_node(nodes, name_contains="New session") or find_node(nodes, key_contains="add-session") or find_node(nodes, key_contains="new")
        if plus_shop:
            tap_node(plus_shop)
            time.sleep(0.35)
            snap("02-project-plus-menu")
            # Try opening Start with a task… directly from this menu!
            menu_nodes = page()
            task_item = find_node(menu_nodes, name_contains="Start with a task") or find_node(menu_nodes, name_contains="task")
            if task_item:
                tap_node(task_item)
                time.sleep(0.45)
                snap("05-start-with-task")
                # Probe program / role / model dropdowns
                for label, match in [("program", "Pi"), ("role", "No role"), ("role2", "Role"), ("model", "Model")]:
                    btn = find_node(page(), name_contains=match)
                    if btn:
                        tap_node(btn)
                        time.sleep(0.3)
                        snap(f"05b-start-{label}-menu")
                        esc()
                esc()
            else:
                esc()

        # Right-click shop project row
        shop_row = find_node(page(), name="shop") or find_node(page(), name_contains="shop")
        if shop_row:
            right_click_node(shop_row)
            time.sleep(0.35)
            snap("03-shop-context-menu")
            esc()

        # Right-click stopped session if present
        stopped_row = find_node(page(), name_contains="Say ok") or find_node(page(), key_contains="ses_")
        if stopped_row:
            right_click_node(stopped_row)
            time.sleep(0.35)
            snap("04-stopped-session-context-menu")
            esc()

        # Go to… / search switcher
        goto_btn = find_node(page(), name_contains="Go to") or find_node(page(), key_contains="go-to") or find_node(page(), key_contains="search")
        if goto_btn:
            tap_node(goto_btn)
            time.sleep(0.35)
            snap("06-go-to-empty")
            type_text("legacy")
            time.sleep(0.45)
            snap("06b-go-to-legacy")
            esc()

    safe_step("sidebar-menus", walk_sidebar_menus)

    # 4. Seed rich team state: Print Lead, Typesetter helper, Attention choice form, 2 automations, uncommitted edits
    Path("/tmp/form-paper.a2ui").write_text(FORM_PAPER)
    _, out_lead, _ = pty_run(
        "01-lead-launch",
        'vibest api session.launch --harness pi --runtime hc --title "Print Lead" --prompt "Coordinate the Saturday print run."',
    )
    m = re.search(r"ses_[0-9A-Za-z]{26}", out_lead)
    if not m:
        raise RuntimeError(f"Could not find lead session ID in: {out_lead}")
    lead_id = m.group(0)
    timings["leadId"] = lead_id
    wait_exec_done(lead_id, 1, timeout=45)

    helper_prompt = run_prompt(
        "Ask about flyer paper stock in Attention.",
        "vibest attention open 'Which paper for weekend flyers?' --issue 1 --ui /tmp/form-paper.a2ui",
    )
    split_cmd = " && ".join([
        f'vibest run --harness pi --title Typesetter --issue 1 -- {json.dumps(helper_prompt)} > /tmp/typesetter.json',
        'printf "\\n- Weekend flyers (200): £38\\n" >> menu.md',
        'printf "Check ink cartridge level.\\n" >> notes.txt',
    ])
    pty_run("02-split", f'vibest send {lead_id} -- {json.dumps(run_prompt("Spawn Typesetter and update menu.", split_cmd))}')
    wait_exec_done(lead_id, 2, timeout=60)
    helper_id = json.loads(Path("/tmp/typesetter.json").read_text())["sessionId"]
    timings["helperId"] = helper_id
    wait_exec_done(helper_id, 1, timeout=45)

    # Create 1 quick automation (fires in 4s) and 1 pending automation (in 10 min)
    pty_run(
        "03-automations",
        f'vibest automation create "Quick ink check" --at "in 4 seconds" --send-to {lead_id} -- "Check ink level." && '
        f'vibest automation create "Saturday door sign" --at "in 10 minutes" --send-to {helper_id} -- "Tape up the door sign."',
    )
    time.sleep(6.0)
    # Wait if lead started executing Quick ink check
    try:
        wait_exec_done(lead_id, 3, timeout=20)
    except Exception:
        pass

    # 5. Live agent Terminal + Chat + menus
    def walk_agent_views():
        press(name_contains="Print Lead")
        time.sleep(0.6)
        snap("07-lead-terminal")
        # Right-click live session row
        lead_row = find_node(page(), name_contains="Print Lead")
        if lead_row:
            right_click_node(lead_row)
            time.sleep(0.35)
            snap("09-open-session-context-menu")
            esc()

        # Switch to Chat
        if find_node(page(), name="Show chat"):
            press(name="Show chat")
            time.sleep(0.6)
            snap("08-lead-chat")

            # Type '/' menu
            field = find_node(page(), key="input") or find_node(page(), role="text-input") or find_node(page(), name_contains="Message")
            if field:
                tap_node(field)
                type_text("/")
                time.sleep(0.45)
                snap("08b-chat-slash-menu")
                send_events([{"type": "key", "name": "Backspace"}])
                time.sleep(0.25)
                type_text("@")
                time.sleep(0.55)
                snap("08c-chat-at-menu")
                send_events([{"type": "key", "name": "Backspace"}])
                time.sleep(0.2)

    safe_step("agent-views", walk_agent_views)

    # 6. Walk EVERY right-side panel tab + '+' menu + sub-menus!
    def walk_panel_tabs():
        # First open panel '+' menu if present
        nodes = page()
        plus_tab = find_node(nodes, name_contains="Add tab") or find_node(nodes, name_contains="New tab") or find_node(nodes, key="panel-add") or find_node(nodes, name="+")
        if plus_tab:
            tap_node(plus_tab)
            time.sleep(0.35)
            snap("10-panel-plus-menu")
            esc()

        # Known tabs to visit cleanly (plus discover any tab-* key!)
        tab_targets = [
            ("11-tab-overview", "tab-overview", "Overview"),
            ("12-tab-agents", "tab-agents", "Agents"),
            ("13a-tab-issues", "tab-issues", "Issues"),
            ("14-tab-prs", "tab-prs", "PRs"),
            ("15-tab-notes", "tab-notes", "Notes"),
            ("16-tab-library", "tab-library", "Library"),
            ("17a-tab-files", "tab-files", "Files"),
            ("18a-tab-changes", "tab-changes", "Changes"),
        ]
        for stem, key, label in tab_targets:
            nodes = page()
            btn = find_node(nodes, key=key) or find_node(nodes, name=label)
            if not btn:
                # Try opening via panel '+' menu
                plus_tab = find_node(nodes, name_contains="Add tab") or find_node(nodes, name_contains="New tab") or find_node(nodes, key="panel-add") or find_node(nodes, name="+")
                if plus_tab:
                    tap_node(plus_tab)
                    time.sleep(0.3)
                    item = find_node(page(), name=label) or find_node(page(), name_contains=label)
                    if item:
                        tap_node(item)
                        time.sleep(0.6)
                    else:
                        esc()
                        log(f"Panel tab not found: {label}")
                        continue
            else:
                tap_node(btn)
                time.sleep(0.65)
            snap(stem)

            if label == "Issues":
                flt = find_node(page(), name_contains="Filter")
                if flt:
                    tap_node(flt)
                    time.sleep(0.3)
                    snap("13b-issues-filter-menu")
                    esc()
                i1 = find_node(page(), name_contains="Print counter flyers")
                if i1:
                    tap_node(i1)
                    time.sleep(0.45)
                    snap("13c-issue-detail")
                    back = find_node(page(), name="Back") or find_node(page(), name_contains="Back")
                    if back:
                        tap_node(back)
                        time.sleep(0.3)
            elif label == "Files":
                menu_file = find_node(page(), name="menu.md") or find_node(page(), name_contains="menu.md")
                if menu_file:
                    tap_node(menu_file)
                    time.sleep(0.5)
                    snap("17b-files-open-menu-md")
                srch = find_node(page(), name_contains="Contents")
                if srch:
                    tap_node(srch)
                    time.sleep(0.3)
                    snap("17c-files-search-contents")
            elif label == "Changes":
                diff_row = find_node(page(), name_contains="menu.md")
                if diff_row:
                    tap_node(diff_row)
                    time.sleep(0.6)
                    snap("18b-changes-diff")
                br = find_node(page(), name_contains="Choose branch") or find_node(page(), name="main")
                if br:
                    tap_node(br)
                    time.sleep(0.3)
                    snap("18c-changes-branch-menu")
                    esc()

        # Project Attention bell (scoped to shop)
        bell = find_node(page(), key_contains="attention", index=0)
        for n in page():
            if usable(n) and ("bell" in (n.get("key") or "").lower() or "project-attention" in (n.get("key") or "").lower() or (n.get("bounds") and n["bounds"][0] > 400 and "attention" in (n.get("name") or "").lower())):
                tap_node(n)
                time.sleep(0.45)
                snap("19-project-attention")
                break

        # Overflow menu if present
        for n in page():
            if usable(n) and n.get("bounds") and n["bounds"][0] > 400 and ("more" in (n.get("name") or "").lower() or "overflow" in (n.get("key") or "").lower()):
                tap_node(n)
                time.sleep(0.3)
                snap("20-panel-overflow")
                esc()
                break

    safe_step("panel-tabs", walk_panel_tabs)

    # 7. Global Attention & Automation
    def walk_globals():
        if find_node(page(), key="attention") or find_node(page(), name_contains="Attention"):
            press(key="attention") if find_node(page(), key="attention") else press(name_contains="Attention")
            time.sleep(0.55)
            snap("21a-global-attention-list")
            item = find_node(page(), name_contains="Which paper")
            if item:
                tap_node(item)
                time.sleep(0.45)
                snap("21b-global-attention-form")
            docs_item = find_node(page(), name_contains="Review docs")
            if docs_item:
                tap_node(docs_item)
                time.sleep(0.45)
                snap("21c-global-attention-docs")

        if find_node(page(), key="automation") or find_node(page(), name_contains="Automation"):
            press(key="automation") if find_node(page(), key="automation") else press(name_contains="Automation")
            time.sleep(0.55)
            snap("22a-global-automation-list")
            p_item = find_node(page(), name_contains="Saturday door sign")
            if p_item:
                tap_node(p_item)
                time.sleep(0.45)
                snap("22b-global-automation-pending")
            f_item = find_node(page(), name_contains="Quick ink check")
            if f_item:
                tap_node(f_item)
                time.sleep(0.45)
                snap("22c-global-automation-done")

    safe_step("globals", walk_globals)

    # 8. Settings — dynamically discover and snapshot EVERY section!
    def walk_settings():
        st_btn = find_node(page(), key="settings") or find_node(page(), name="Settings") or find_node(page(), name_contains="Settings")
        if not st_btn:
            log("Settings button not found")
            return
        tap_node(st_btn)
        time.sleep(0.55)
        snap("23-settings-0-initial")
        # Find all left-nav buttons inside Settings (bounds x < 420 and y > 60)
        seen_names = set()
        candidates = []
        for n in page():
            b = n.get("bounds")
            name = (n.get("name") or "").strip()
            if usable(n) and b and b[0] < 480 and name and name not in seen_names:
                key = n.get("key") or ""
                if key.startswith("settings-") or name in ("Look", "Appearance", "Terminal", "Alerts", "Notifications", "Machines", "Computers", "Shortcuts", "General", "About", "Updates", "Experimental", "Advanced", "Account", "Agents", "Harnesses", "Privacy", "Language"):
                    seen_names.add(name)
                    candidates.append((key, name))
        log(f"Settings nav candidates: {candidates}")
        for idx, (key, name) in enumerate(candidates, start=1):
            btn = find_node(page(), key=key) if key else find_node(page(), name=name)
            if not btn:
                continue
            tap_node(btn)
            time.sleep(0.45)
            snap(f"23-settings-{idx}-{slugify(name)}")

    safe_step("settings", walk_settings)

    # 9. CLI Help & Daily Output Audit
    safe_step("cli-audit", lambda: run_cli_audit(lead_id))

    # Shut down desktop cleanly
    try:
        desk_proc.terminate()
        desk_proc.wait(timeout=10)
    except Exception:
        pass

    (OUT / "timings.json").write_text(json.dumps(timings, indent=2) + "\n")
    (OUT / "walk.log").write_text("\n".join(notes) + "\n")
    log("DONE: " + json.dumps(timings))


if __name__ == "__main__":
    main()
