#!/usr/bin/env python3
"""Round 40 less-is-more walk: every page, menu, setting, command, and text (desktop + CLI)."""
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

FORM_PADS = """<a2ui>
surface("main")
$/note = ""
root = Column([
  Text("Two front brake pads fit the winter commuter bike. Which set should we stock before Saturday?"),
  TextField("Optional note", $/note, placeholder="e.g. 4 pairs on the front rack", variant="longText"),
  Row([
    Button(Text("Organic pads"), action=Event("reply", userMessage=formatString("Organic pads. Note: ${/note}"))),
    Button(Text("Sintered pads"), "primary", action=Event("reply", userMessage=formatString("Sintered pads. Note: ${/note}")))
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


def redact(s):
    s = re.sub(r"link=[^\s\"']+", "link=<REDACTED>", s)
    s = re.sub(r"vbi1_\S+", "vbi1_<REDACTED>", s)
    return s


def pty_run(name, shell_cmd, timeout=60):
    out_file = OUT / f"pty-{name}.txt"
    wrapped = f"stty cols 110; {shell_cmd}"
    rc, out, ms = slot_exec("repos/shop", f"script -qec {json.dumps(wrapped)} {json.dumps(str(out_file))}", timeout=timeout)
    txt = strip_ansi(out_file.read_text(errors="replace")) if out_file.exists() else strip_ansi(out)
    txt = redact(txt)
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
        name = redact((t.get("name") or "").replace("\n", " "))[:140]
        key = t.get("key") or ""
        val = redact((t.get("value") or "").replace("\n", " "))[:80] if isinstance(t.get("value"), str) else ""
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
            there = [f'{t.get("name","")[:35]}[{t.get("key","")}]' for t in nodes if usable(t)][:40]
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
    return send_events([{"type": "secondary-click", "key": node.get("key") or ""}])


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
            "bun", str(ROOT / "acceptance/src/main.ts"), "exec", "op", ".",
            str(DESKTOP_BIN), "--realtime", "--inspect-socket", SOCK,
            "--size", "1280x800", "--scale", "2", "--theme", theme,
        ],
        stdout=logf, stderr=subprocess.STDOUT, start_new_session=True,
    )
    idle_ms = None
    for _ in range(150):
        rc, _, _ = sh(["rune", "inspect", "wait", "--socket", SOCK, "--idle", "--timeout", "10", "--compact"], timeout=15)
        if rc == 0:
            idle_ms = int(round((time.monotonic() - t0) * 1000))
            break
        time.sleep(0.1)
    if idle_ms is None:
        raise RuntimeError("vibest-desktop did not reach idle:\n" + Path("/tmp/desktop.log").read_text(errors="replace")[-2000:])
    return proc, idle_ms


def slugify(text):
    s = re.sub(r"[^a-z0-9]+", "-", (text or "item").lower()).strip("-")
    return s[:28] or "item"


def safe_step(label, fn):
    try:
        fn()
    except Exception as e:
        log(f"STEP FAILED [{label}]: {e}")
        try:
            snap(f"stuck-{label}", dump=True, wait_idle_s=1)
        except Exception:
            pass


STOP_HEADERS = {
    "flags:", "global flags:", "usage:", "options:", "examples:",
    "paths:", "for ai agents:", "environment:", "output:", "notes:", "learn more:",
    "additional help:",
}


def parse_help_commands(help_text):
    """Extract subcommand names from ALL command group headings in vibest --help."""
    cmds = []
    in_section = False
    for raw in help_text.splitlines():
        s = raw.strip()
        if s.endswith(":") and not s.startswith("-"):
            low = s.lower()
            if low in STOP_HEADERS:
                in_section = False
            elif len(s) < 40 and re.match(r"^[A-Za-z][A-Za-z0-9 _-]+:$", s):
                in_section = True
            else:
                in_section = False
            continue
        if in_section:
            if not s:
                continue
            m = re.match(r"^\s{2,}([a-z][a-z0-9_-]*)\s{2,}", raw.rstrip())
            if m:
                c = m.group(1)
                if c not in cmds and c not in ("help", "completion"):
                    cmds.append(c)
    return cmds


def run_cli_audit(lead_id):
    log("Starting COMPLETE CLI help and output audit...")
    summary = []
    seen = set()

    def save_help(path_parts):
        slug = "-".join(path_parts) if path_parts else "root"
        if slug in seen:
            return ""
        seen.add(slug)
        cmd = "vibest " + " ".join(path_parts + ["--help"]) if path_parts else "vibest --help"
        cmd_str = f"stty cols 110; {cmd}"
        rc, out, ms = slot_exec("repos/shop", f"script -qec {json.dumps(cmd_str)} /dev/null", timeout=30)
        txt = redact(strip_ansi(out))
        (CLI_HELP_DIR / f"{slug}.txt").write_text(txt)
        lines = txt.splitlines()
        usage_line = next((i + 1 for i, l in enumerate(lines) if l.strip().startswith("Usage:")), None)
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
    parsed_top = parse_help_commands(root_help)
    explicit_top = [
        "ls", "session", "project", "issue", "attention", "automation",
        "environment", "device", "config", "server", "mcp", "harness",
        "plugin", "skill", "agent", "result", "read", "send", "run",
        "status", "doctor", "upgrade", "stop", "archive", "api", "web",
        "logs", "login", "logout",
    ]
    top_cmds = list(dict.fromkeys(parsed_top + explicit_top))
    log(f"Top-level commands ({len(top_cmds)}): parsed={parsed_top}")

    for cmd in top_cmds:
        htxt = save_help([cmd])
        if "unknown command" in htxt.lower():
            continue
        subs = parse_help_commands(htxt)
        for sub in subs:
            stxt = save_help([cmd, sub])
            if "unknown command" in stxt.lower():
                continue
            for sub2 in parse_help_commands(stxt):
                save_help([cmd, sub, sub2])

    daily = [
        ("status", "vibest status || true"),
        ("server-status", "vibest server status || true"),
        ("doctor", "vibest doctor || true"),
        ("ls", "vibest ls"),
        ("ls-stopped", "vibest ls --stopped"),
        ("ls-all", "vibest ls --all"),
        ("project-ls", "vibest project ls"),
        ("issue-ls", "vibest issue ls"),
        ("issue-get-1", "vibest issue get 1"),
        ("attention-ls", "vibest attention ls"),
        ("attention-ls-all", "vibest attention ls --all"),
        ("automation-ls", "vibest automation ls"),
        ("environment-ls", "vibest environment ls || true"),
        ("device-ls", "vibest device ls || true"),
        ("config-ls", "vibest config ls || true"),
        ("config-get", "vibest config get || true"),
        ("harness-ls", "vibest harness ls || true"),
        ("mcp-ls", "vibest mcp ls || true"),
        ("plugin-ls", "vibest plugin ls || true"),
        ("skill-ls", "vibest skill ls || true"),
        ("result-lead", f"vibest result {lead_id}"),
        ("read-lead", f"vibest read {lead_id}"),
    ]
    for name, c in daily:
        pty_run(name, c, timeout=30)

    (OUT / "cli-audit.json").write_text(json.dumps(summary, indent=2) + "\n")
    log(f"CLI audit complete: {len(summary)} help pages captured")


def main():
    commit = subprocess.check_output(["git", "log", "-1", "--format=%h %s"], text=True).strip()
    log(f"Round 40 less-is-more walk on main {commit}")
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

    # 3. Sidebar: Add project chooser, New session + pickers, project context menu (closed)
    def walk_sidebar():
        # Right-click shop project before live session
        shop_row = find_node(page(), name="shop") or find_node(page(), name_contains="shop")
        if shop_row:
            right_click_node(shop_row)
            time.sleep(0.35)
            snap("02-shop-ctx-closed")
            esc()

        # Add project chooser
        add_proj = find_node(page(), key_contains="add-project") or find_node(page(), name_contains="Add project")
        if add_proj:
            tap_node(add_proj)
            time.sleep(0.45)
            snap("03-add-project")
            esc()

        # Hover shop or press New session
        ns = find_node(page(), name_contains="New session") or find_node(page(), key_contains="new-session")
        if ns:
            tap_node(ns)
            time.sleep(0.45)
            snap("04-new-session")
            for label, nc in [("04b-ns-program", "Pi"), ("04c-ns-role", "coordinator"), ("04d-ns-model", "Local")]:
                btn = find_node(page(), name_contains=nc)
                if btn and btn.get("bounds") and btn["bounds"][1] > 200:
                    tap_node(btn)
                    time.sleep(0.3)
                    snap(label)
                    esc()
            esc()

    safe_step("sidebar", walk_sidebar)

    # 4. Launch live Workshop Lead + choice Attention item + automations via CLI
    rc, out, _ = slot_exec("repos/shop", 'vibest api session.launch --harness pi --runtime hc --title "Workshop Lead" --prompt "Say ok."')
    m = re.search(r"ses_[0-9A-Za-z]{26}", out)
    if not m:
        raise RuntimeError(f"Failed to launch Workshop Lead: {out}")
    lead_id = m.group(0)
    wait_exec_done(lead_id, 1)
    log(f"Workshop Lead ready: {lead_id}")

    # Make a quick dirty change in shop so Changes has content!
    slot_exec("repos/shop", 'printf "\n- Tire seating check: £10\n" >> menu.md && printf "Check chain wear gauge\n" > check.txt')

    # Open choice Attention item via scripted agent run
    form_cmd = f"cat > /tmp/pads.a2ui <<'EOF'\n{FORM_PADS}\nEOF\nvibest attention open \"Which brake pads for Saturday?\" --issue 1 --ui /tmp/pads.a2ui"
    slot_exec("repos/shop", f"vibest send {lead_id} -- {json.dumps(run_prompt('Ask Sam about pads', form_cmd))}")
    wait_exec_done(lead_id, 2)

    # Create pending + quick finished automations
    slot_exec("repos/shop", f'vibest automation create "Saturday door sign" "Put up workshop hours." --at "in 35 minutes" --send-to {lead_id}')
    slot_exec("repos/shop", f'vibest automation create "Quick ink check" "Check chalk marker." --at "in 1 minute" --send-to {lead_id}')
    time.sleep(1.5)

    # Also write a project artifact so Library is non-empty!
    slot_exec("repos/shop", 'p=$(vibest project ls | node -e "const d=JSON.parse(require(\'fs\').readFileSync(0,\'utf8\')); console.log((d.data??d).find(x=>x.name===\'shop\')?.projectId??\'\')"); echo "PROJECT=$p"')

    # 5. Live Workshop Lead Chat, Terminal, menus, /, @, Command Palette
    def walk_chat_and_term():
        row = find_node(page(), name_contains="Workshop Lead")
        if row:
            tap_node(row)
            time.sleep(0.7)
        snap("05-lead-chat")

        # Hover/right-click open session row in sidebar
        shop_row = find_node(page(), name_contains="Workshop Lead") or find_node(page(), name="shop")
        if shop_row:
            right_click_node(shop_row)
            time.sleep(0.35)
            snap("05b-session-ctx-menu")
            esc()

        # Right-click shop project row WITH open session
        sr = find_node(page(), name="shop")
        if sr:
            right_click_node(sr)
            time.sleep(0.35)
            snap("05c-shop-ctx-open")
            esc()

        # '/' menu and '@' menu in Chat composer
        inp = find_node(page(), key="input") or find_node(page(), name_contains="Message")
        if inp:
            tap_node(inp)
            time.sleep(0.2)
            type_text("/")
            time.sleep(0.35)
            snap("05d-chat-slash")
            send_events([{"type": "key", "name": "BackSpace"}])
            time.sleep(0.2)
            type_text("@")
            time.sleep(0.35)
            snap("05e-chat-at")
            send_events([{"type": "key", "name": "BackSpace"}])
            time.sleep(0.2)

        # Command palette (Ctrl+k on Linux)
        send_events([{"type": "key", "name": "k", "modifiers": ["ctrl"]}])
        time.sleep(0.45)
        snap("06-command-palette")
        esc()

        # Terminal view + right-click menu
        term_btn = find_node(page(), name_contains="Show terminal") or find_node(page(), name="Terminal")
        if term_btn:
            tap_node(term_btn)
            time.sleep(0.6)
            snap("07-terminal")
            send_events([{"type": "secondary-click", "x": 640, "y": 400}])
            time.sleep(0.35)
            snap("07b-terminal-ctx-menu")
            esc()
            chat_btn = find_node(page(), name_contains="Show chat") or find_node(page(), name="Chat")
            if chat_btn:
                tap_node(chat_btn)
                time.sleep(0.5)

    safe_step("chat-term", walk_chat_and_term)

    # 6. Panel '+' menu and EVERY panel tab!
    def walk_panels():
        # First inspect Overview & Agents if already tabs
        for label, stem in [
            ("Overview", "08-tab-overview"),
            ("Agents", "09-tab-agents"),
            ("Issues", "10-tab-issues"),
            ("PRs", "11-tab-prs"),
            ("Notes", "12-tab-notes"),
            ("Library", "13-tab-library"),
            ("Files", "14-tab-files"),
            ("Changes", "15-tab-changes"),
        ]:
            btn = find_node(page(), name=label, role="tab") or find_node(page(), name=label)
            if not btn or (btn.get("bounds") and btn["bounds"][0] < 240):
                # Open via panel-add-button!
                plus = find_node(page(), key="panel-add-button") or find_node(page(), key_contains="panel-add")
                if not plus:
                    log(f"panel-add-button not found for {label}")
                    continue
                tap_node(plus)
                time.sleep(0.35)
                if label == "Notes":
                    snap("08b-panel-add-menu")
                item = find_node(page(), name=label) or find_node(page(), name_contains=label)
                if not item:
                    esc()
                    log(f"Panel menu item not found: {label}")
                    continue
                tap_node(item)
                time.sleep(0.6)
            else:
                tap_node(btn)
                time.sleep(0.55)
            snap(stem)

            if label == "Issues":
                flt = find_node(page(), name_contains="Filter")
                if flt:
                    tap_node(flt)
                    time.sleep(0.3)
                    snap("10b-issues-filter")
                    esc()
                i1 = find_node(page(), name_contains="Order winter brake pads")
                if i1:
                    tap_node(i1)
                    time.sleep(0.45)
                    snap("10c-issue-detail")
                    bk = find_node(page(), name="Back") or find_node(page(), name_contains="Back")
                    if bk:
                        tap_node(bk)
                        time.sleep(0.3)
            elif label == "Files":
                mf = find_node(page(), name="menu.md") or find_node(page(), name_contains="menu.md")
                if mf:
                    tap_node(mf)
                    time.sleep(0.5)
                    snap("14b-files-menu-md")
                    act = find_node(page(), name_contains="File actions") or find_node(page(), key_contains="file-actions")
                    if act:
                        tap_node(act)
                        time.sleep(0.3)
                        snap("14c-files-actions-menu")
                        esc()
                fl = find_node(page(), name="flyer.html") or find_node(page(), name_contains="flyer.html")
                if fl:
                    tap_node(fl)
                    time.sleep(0.5)
                    snap("14d-files-flyer-html")
            elif label == "Changes":
                dr = find_node(page(), name_contains="menu.md")
                if dr:
                    tap_node(dr)
                    time.sleep(0.55)
                    snap("15b-changes-diff")
                br = find_node(page(), name_contains="Choose branch") or find_node(page(), name="main")
                if br:
                    tap_node(br)
                    time.sleep(0.3)
                    snap("15c-changes-branch-menu")
                    esc()

    safe_step("panels", walk_panels)

    # 7. Global Attention & Automation
    def walk_globals():
        att = find_node(page(), key="attention") or find_node(page(), name="Attention")
        if att:
            tap_node(att)
            time.sleep(0.55)
            snap("16-global-attention-list")
            item = find_node(page(), name_contains="brake pads")
            if item:
                tap_node(item)
                time.sleep(0.45)
                snap("16b-global-attention-form")
            docs_it = find_node(page(), name_contains="Review docs")
            if docs_it:
                tap_node(docs_it)
                time.sleep(0.45)
                snap("16c-global-attention-docs")

        aut = find_node(page(), key="automation") or find_node(page(), name="Automation")
        if aut:
            tap_node(aut)
            time.sleep(0.55)
            snap("17-global-automation-list")
            p_it = find_node(page(), name_contains="Saturday door sign")
            if p_it:
                tap_node(p_it)
                time.sleep(0.45)
                snap("17b-global-automation-pending")
            f_it = find_node(page(), name_contains="Quick ink check")
            if f_it:
                tap_node(f_it)
                time.sleep(0.45)
                snap("17c-global-automation-done")

    safe_step("globals", walk_globals)

    # 8. Settings — EVERY section + Environments QR / Copy link / Add machine
    def walk_settings():
        st_btn = find_node(page(), key="settings") or find_node(page(), name="Settings") or find_node(page(), name_contains="Settings")
        if not st_btn:
            log("Settings button not found")
            return
        tap_node(st_btn)
        time.sleep(0.55)
        snap("18-settings-0-initial")
        nodes = page()
        # Dynamically discover every left-nav section inside Settings!
        seen_names = set()
        candidates = []
        for n in page():
            b = n.get("bounds")
            name = (n.get("name") or "").strip()
            key = n.get("key") or ""
            if usable(n) and b and b[0] < 480 and name and name not in seen_names:
                if key.startswith("settings-") or name in ("Look", "Appearance", "Terminal", "Alerts", "Notifications", "Environments", "Machines", "Computers", "Shortcuts", "General", "About", "Updates", "Experimental", "Advanced", "Account", "Agents", "Harnesses", "Privacy", "Language"):
                    seen_names.add(name)
                    candidates.append((key, name))
        log(f"Settings nav candidates: {candidates}")
        for idx, (key, label) in enumerate(candidates, start=1):
            tab = find_node(page(), key=key) if key else find_node(page(), name=label)
            if not tab:
                continue
            tap_node(tab)
            time.sleep(0.45)
            snap(f"18-settings-{idx}-{slugify(label)}")
            if label in ("Environments", "Machines", "Computers"):
                qr = find_node(page(), name_contains="Connect phone") or find_node(page(), name_contains="QR") or find_node(page(), name_contains="Invite") or find_node(page(), name_contains="Pair")
                if qr:
                    tap_node(qr)
                    time.sleep(0.5)
                    snap("18b-settings-phone-qr")
                    esc()
                add_m = find_node(page(), name_contains="Add…") or find_node(page(), name_contains="Add...") or find_node(page(), name_contains="Add machine") or find_node(page(), name_contains="Add environment")
                if add_m:
                    tap_node(add_m)
                    time.sleep(0.45)
                    snap("18c-settings-add-dialog")
                    esc()
        esc()

    safe_step("settings", walk_settings)

    # 9. Complete CLI audit
    safe_step("cli-audit", lambda: run_cli_audit(lead_id))

    timings["finishedUtc"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    (OUT / "timings.json").write_text(json.dumps(timings, indent=2) + "\n")
    (OUT / "notes.txt").write_text("\n".join(notes) + "\n")
    log("Done! Walk complete.")

    desk_proc.terminate()
    slot_proc.terminate()


if __name__ == "__main__":
    main()
