#!/usr/bin/env python3
"""Round 41 Newcomer Desktop + Linux README walk (pass 2):
Part A: Empty desktop newcomer home (/tmp/r41-empty, v0.0.12 + Pi, NO herdr-core yet) -> F205/F206/F236 check & Install click + diagnostics
Part B: Real Linux README install in actual $HOME (curl -fsSL https://vibest.dev/install.sh | sh) -> bare `vibest` -> README 2-agent starter prompt -> hours.md edit -> CLI checks
Part C: origin/main desktop client opened against Noah's real $HOME (public v0.0.12) -> Overview, Agents, Chat, Changes + comment, Files, Library, Issues, PRs, Add project, Settings + Devices Connect QR & Copy link, Attention page, draft persistence
Part D: Extra newcomer folder checks (0-commit git repo, plain non-git folder, no coding agent installed).
"""
import fcntl
import json
import os
import pty
import re
import select
import shutil
import struct
import subprocess
import termios
import time
from pathlib import Path

from PIL import Image

ROOT = Path.cwd()
REAL_HOME = Path.home()
OUT = ROOT / "walk-out"
TERM_OUT = OUT / "terminal"
PICS_ROOT = Path("/tmp/r41-pics-root")
PICTURES = PICS_ROOT / "pictures"
SOCK = "/tmp/r41-desktop.sock"
DESKTOP_BIN = ROOT / "packages/desktop/target/debug/vibest-desktop"

OUT.mkdir(parents=True, exist_ok=True)
TERM_OUT.mkdir(parents=True, exist_ok=True)
PICTURES.mkdir(parents=True, exist_ok=True)

ANSI = re.compile(r"\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])")
SGR = re.compile(r"\x1b\[([0-9;]*)m")
timings = {}
notes = []


def strip_ansi(s: str) -> str:
    return ANSI.sub("", s).replace("\r\n", "\n").replace("\r", "\n")


def redact(s: str) -> str:
    s = re.sub(r"link=[^\s\"']+", "link=<REDACTED>", s)
    s = re.sub(r"vbi1_\S+", "vbi1_<REDACTED>", s)
    return s


def log(msg: str):
    line = f"[{time.strftime('%H:%M:%S', time.gmtime())}] {msg}"
    print(line, flush=True)
    notes.append(line)


def clean_path_without_local(extra_dirs=()):
    parts = [p for p in os.environ.get("PATH", "").split(":") if p and not p.endswith("/.local/bin")]
    return ":".join([str(d) for d in extra_dirs] + parts)


def make_env(home_dir: Path, pi_bin_dir: Path | None, include_local_bin=True, isolated_xdg=False, vibest_home: Path | None = None):
    home_dir.mkdir(parents=True, exist_ok=True)
    env = {k: v for k, v in os.environ.items() if k not in ("CI", "GITHUB_ACTIONS", "GITHUB_TOKEN")}
    env["HOME"] = str(home_dir)
    if vibest_home is not None:
        env["VIBEST_HOME"] = str(vibest_home)
    elif home_dir != REAL_HOME:
        env["VIBEST_HOME"] = str(home_dir / ".vibest")
    else:
        env.pop("VIBEST_HOME", None)
    if isolated_xdg:
        env["XDG_STATE_HOME"] = str(home_dir / ".local/state")
        env["XDG_DATA_HOME"] = str(home_dir / ".local/share")
        env["XDG_CONFIG_HOME"] = str(home_dir / ".config")
        env["XDG_CACHE_HOME"] = str(home_dir / ".cache")
        env.pop("XDG_RUNTIME_DIR", None)
    extra = []
    if include_local_bin:
        extra.append(home_dir / ".local/bin")
    if pi_bin_dir:
        extra.append(pi_bin_dir)
    env["PATH"] = clean_path_without_local(extra)
    env["PI_SKIP_VERSION_CHECK"] = "1"
    env["PI_OFFLINE"] = "1"
    env["NO_PROXY"] = "127.0.0.1,localhost"
    env["no_proxy"] = "127.0.0.1,localhost"
    env["TERM"] = "xterm-256color"
    return env


def setup_pi_config(home_dir: Path, port: int = 8931):
    pi_agent = home_dir / ".pi" / "agent"
    pi_agent.mkdir(parents=True, exist_ok=True)
    (pi_agent / "models.json").write_text(json.dumps({
        "providers": {
            "local": {
                "baseUrl": f"http://127.0.0.1:{port}/v1",
                "apiKey": "none",
                "api": "openai-completions",
                "models": [
                    {"id": "local", "name": "Local", "contextWindow": 200000, "maxTokens": 8000, "reasoning": True, "input": ["text", "image"]},
                    {"id": "local-large", "name": "Local Large", "contextWindow": 200000, "maxTokens": 8000, "reasoning": True, "input": ["text", "image"]},
                ],
            }
        }
    }))
    (pi_agent / "settings.json").write_text(json.dumps({
        "defaultProvider": "local",
        "defaultModel": "local",
        "quietStartup": True,
    }))


def sh(cmd, *, env=None, cwd=None, timeout=120):
    t0 = time.monotonic()
    p = subprocess.run(cmd, env=env, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, timeout=timeout)
    ms = int(round((time.monotonic() - t0) * 1000))
    return p.returncode, p.stdout, ms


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
        time.sleep(0.1)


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


def press(*, key=None, name=None, name_contains=None, key_contains=None, role=None, index=0, limit=12):
    node, _ = until(
        lambda ns: find_node(ns, key=key, name=name, name_contains=name_contains, key_contains=key_contains, role=role, index=index),
        f"press key={key} name={name} contains={name_contains} key_contains={key_contains}",
        limit=limit,
    )
    if node.get("disabled"):
        raise RuntimeError(f"Control disabled: {node.get('name')} [{node.get('key')}]")
    return tap_node(node)


def esc():
    send_events([{"type": "key", "name": "Escape"}])
    time.sleep(0.3)


def type_text(text):
    send_events([{"type": "type", "text": text}])


def launch_desktop(env, log_path: Path, theme="light"):
    Path(SOCK).unlink(missing_ok=True)
    t0 = time.monotonic()
    logf = open(log_path, "wb")
    proc = subprocess.Popen(
        [
            str(DESKTOP_BIN), "--realtime", "--inspect-socket", SOCK,
            "--size", "1280x800", "--scale", "2", "--theme", theme,
        ],
        cwd=str(PICS_ROOT),
        env=env,
        stdout=logf,
        stderr=subprocess.STDOUT,
        start_new_session=True,
    )
    idle_ms = None
    for _ in range(150):
        rc, _, _ = sh(["rune", "inspect", "wait", "--socket", SOCK, "--idle", "--timeout", "10", "--compact"], timeout=15)
        if rc == 0:
            idle_ms = int(round((time.monotonic() - t0) * 1000))
            break
        time.sleep(0.1)
    if idle_ms is None:
        raise RuntimeError("vibest-desktop did not reach idle:\n" + log_path.read_text(errors="replace")[-2000:])
    return proc, idle_ms


def stop_desktop(proc):
    if proc is None:
        return
    try:
        proc.terminate()
        proc.wait(timeout=8)
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass
    Path(SOCK).unlink(missing_ok=True)
    time.sleep(0.5)


def safe(label, fn):
    try:
        fn()
    except Exception as e:
        log(f"STEP FAILED [{label}]: {e}")
        try:
            snap(f"stuck-{label}", dump=True, wait_idle_s=1)
        except Exception:
            pass


def parse_ansi_qr_line(raw_line: str):
    fg_dark, bg_dark, reverse = True, False, False
    top_row, bot_row, sgr_seen = [], [], set()
    i, n = 0, len(raw_line)
    while i < n:
        if raw_line[i] == "\x1b" and i + 1 < n and raw_line[i + 1] == "[":
            m = SGR.match(raw_line, i)
            if m:
                code_str = m.group(1)
                sgr_seen.add(code_str)
                codes = [int(c) for c in code_str.split(";") if c.isdigit()] if code_str else [0]
                j = 0
                while j < len(codes):
                    c = codes[j]
                    if c == 0:
                        fg_dark, bg_dark, reverse = True, False, False
                    elif c == 7:
                        reverse = True
                    elif c == 27:
                        reverse = False
                    elif c in (30, 90):
                        fg_dark = True
                    elif c in (37, 97):
                        fg_dark = False
                    elif c in (40, 100):
                        bg_dark = True
                    elif c in (47, 107):
                        bg_dark = False
                    elif c == 38 and j + 2 < len(codes) and codes[j + 1] == 5:
                        fg_dark = codes[j + 2] < 8 or codes[j + 2] == 16 or (232 <= codes[j + 2] <= 243)
                        j += 2
                    elif c == 48 and j + 2 < len(codes) and codes[j + 1] == 5:
                        bg_dark = codes[j + 2] < 8 or codes[j + 2] == 16 or (232 <= codes[j + 2] <= 243)
                        j += 2
                    elif c == 38 and j + 4 < len(codes) and codes[j + 1] == 2:
                        fg_dark = (codes[j + 2] + codes[j + 3] + codes[j + 4]) < 384
                        j += 4
                    elif c == 48 and j + 4 < len(codes) and codes[j + 1] == 2:
                        bg_dark = (codes[j + 2] + codes[j + 3] + codes[j + 4]) < 384
                        j += 4
                    j += 1
                i = m.end()
                continue
            k = i + 2
            while k < n and not ("@" <= raw_line[k] <= "~"):
                k += 1
            i = k + 1
            continue
        ch = raw_line[i]
        i += 1
        if ch in ("\r", "\n"):
            continue
        eff_fg = (not fg_dark) if reverse else fg_dark
        eff_bg = (not bg_dark) if reverse else bg_dark
        if ch == " ":
            top_row.append(eff_bg); bot_row.append(eff_bg)
        elif ch == "▄":
            top_row.append(eff_bg); bot_row.append(eff_fg)
        elif ch == "▀":
            top_row.append(eff_fg); bot_row.append(eff_bg)
        elif ch == "█":
            top_row.append(eff_fg); bot_row.append(eff_fg)
        else:
            return None, None, sgr_seen
    return top_row, bot_row, sgr_seen


# ---------------------------------------------------------------------------
# 0. Install Pi 1.10.0 as shared existing coding agent & prepare ~/bookshop
# ---------------------------------------------------------------------------
log("Installing Pi 1.10.0 as existing coding agent...")
pi_prefix = Path("/tmp/r41-agents")
pi_prefix.mkdir(parents=True, exist_ok=True)
subprocess.run(
    ["npm", "install", "--prefix", str(pi_prefix), "--no-audit", "--no-fund", "@earendil-works/pi-coding-agent@1.10.0"],
    check=True,
)
pi_bin_dir = Path("/tmp/r41-existing-tools")
pi_bin_dir.mkdir(exist_ok=True)
pi_link = pi_bin_dir / "pi"
if pi_link.exists() or pi_link.is_symlink():
    pi_link.unlink()
pi_link.symlink_to(pi_prefix / "node_modules/.bin/pi")

NOAH_REPO = REAL_HOME / "bookshop"
if NOAH_REPO.exists():
    shutil.rmtree(NOAH_REPO)
(NOAH_REPO / "docs").mkdir(parents=True, exist_ok=True)
subprocess.run(["git", "init", "-b", "main"], cwd=NOAH_REPO, check=True)
subprocess.run(["git", "config", "user.name", "Noah Patel"], cwd=NOAH_REPO, check=True)
subprocess.run(["git", "config", "user.email", "noah@bookshop.example"], cwd=NOAH_REPO, check=True)
(NOAH_REPO / "README.md").write_text("# Noah's Bookshop\n\nNeighborhood bookshop schedule, events, and checklists.\n")
(NOAH_REPO / "hours.md").write_text(
    "# Noah's Bookshop\n\n## Opening Hours\n\n"
    "- Monday–Friday: 10:00–18:00\n"
    "- Saturday: 10:00–17:00\n"
    "- Sunday: 11:00–16:00\n"
)
(NOAH_REPO / "inventory.md").write_text("# Featured Shelf\n\n- Autumn mysteries\n- Picture books for story hour\n")
(NOAH_REPO / "docs/opening-checklist.md").write_text("# Opening Checklist\n\n1. Unlock front door\n2. Check hours.md sign\n3. Brew kettle\n")
subprocess.run(["git", "add", "."], cwd=NOAH_REPO, check=True)
subprocess.run(["git", "commit", "-m", "Initial bookshop repository"], cwd=NOAH_REPO, check=True)

model_env = {**os.environ, "PROJECT": str(NOAH_REPO), "MODEL_LOG": str(OUT / "model.log"), "MODEL_PORT": "8931"}
subprocess.Popen(
    ["node", str(ROOT / "walk41-desktop/model.mjs")],
    env=model_env,
    stdout=open(OUT / "model-stdout.txt", "w"),
    stderr=subprocess.STDOUT,
    start_new_session=True,
)
time.sleep(1)

# ---------------------------------------------------------------------------
# PART A: Empty desktop newcomer home (/tmp/r41-empty, v0.0.12 + Pi, NO herdr-core)
# ---------------------------------------------------------------------------
log("=== PART A: Empty desktop newcomer home (no herdr-core) ===")
EMPTY_HOME = Path("/tmp/r41-empty")
shutil.rmtree(EMPTY_HOME, ignore_errors=True)
EMPTY_HOME.mkdir(parents=True)
setup_pi_config(EMPTY_HOME)

sample_repo = EMPTY_HOME / "sample-bookshop"
sample_repo.mkdir()
subprocess.run(["git", "init", "-b", "main"], cwd=sample_repo, check=True)
subprocess.run(["git", "config", "user.name", "Noah Patel"], cwd=sample_repo, check=True)
subprocess.run(["git", "config", "user.email", "noah@bookshop.example"], cwd=sample_repo, check=True)
(sample_repo / "README.md").write_text("# Sample Bookshop\n\nHello newcomer.\n")
subprocess.run(["git", "add", "."], cwd=sample_repo, check=True)
subprocess.run(["git", "commit", "-m", "Init sample"], cwd=sample_repo, check=True)

empty_env_no_local = make_env(EMPTY_HOME, pi_bin_dir, include_local_bin=False, isolated_xdg=True)
rc, out, ms = sh(["sh", "-c", "curl -fsSL https://vibest.dev/install.sh | sh"], env=empty_env_no_local)
timings["part_a_install_ms"] = ms
assert rc == 0, out
empty_env = make_env(EMPTY_HOME, pi_bin_dir, include_local_bin=True, isolated_xdg=True)

proc_a = None
try:
    proc_a, idle_ms = launch_desktop(empty_env, OUT / "desktop-empty.log")
    timings["part_a_desktop_launch_ms"] = idle_ms
    time.sleep(1.0)
    snap("01-empty-start")

    def part_a_steps():
        nodes = page()
        start_btn = find_node(nodes, name_contains="Start vibest")
        if start_btn:
            t0 = time.monotonic()
            tap_node(start_btn)
            until(lambda ns: find_node(ns, name_contains="Choose a folder") or find_node(ns, key="add-project"), "connected empty desktop", limit=25)
            timings["part_a_start_vibest_ms"] = int(round((time.monotonic() - t0) * 1000))
            time.sleep(0.5)
            snap("02-empty-connected")

        press(name_contains="Choose a folder")
        time.sleep(0.8)
        snap("03a-empty-add-project")

        nodes = page()
        sample_row = find_node(nodes, name_contains="sample-bookshop")
        if sample_row:
            tap_node(sample_row)
            time.sleep(0.4)
            add_btn = find_node(page(), name="Add") or find_node(page(), name_contains="Add ")
            if add_btn:
                tap_node(add_btn)
        time.sleep(1.0)
        snap("04a-sample-added")

        nodes = page()
        task_inp = find_node(nodes, key="input") or find_node(nodes, role="text-input")
        if task_inp:
            tap_node(task_inp)
            time.sleep(0.2)
            type_text("Check README.md")
            time.sleep(0.3)
            t_start_no_hc = time.monotonic()
            send_events([{"type": "key", "name": "Enter"}])
            end_wait = time.monotonic() + 18
            while time.monotonic() < end_wait:
                ns = page()
                says = next((n.get("name") or "" for n in ns if n.get("key") == "start-says"), "")
                has_install = find_node(ns, name_contains="Install")
                has_chat = find_node(ns, name="Show terminal") or find_node(ns, name="Show chat")
                if has_install or has_chat or (says and "Starting" not in says):
                    break
                time.sleep(0.3)
            timings["part_a_start_no_hc_settle_ms"] = int(round((time.monotonic() - t_start_no_hc) * 1000))
            time.sleep(0.5)
            snap("04b-sample-start-no-hc")

            nodes_after = page()
            install_btn = find_node(nodes_after, name_contains="Install")
            if install_btn:
                log(f"F205: Found Install button on New session: {install_btn.get('name')} [{install_btn.get('key')}]")
                t_inst = time.monotonic()
                tap_node(install_btn)
                end_inst = time.monotonic() + 30
                while time.monotonic() < end_inst:
                    ns = page()
                    toast = find_node(ns, key_contains="message-")
                    hc_bin = EMPTY_HOME / ".local/bin/hc"
                    if toast or hc_bin.exists():
                        time.sleep(2.0)
                        break
                    time.sleep(0.4)
                timings["part_a_install_hc_click_ms"] = int(round((time.monotonic() - t_inst) * 1000))
                snap("04c-after-install-hc")

                # Diagnose why herdr-core didn't answer after Install
                _, diag1, _ = sh(["sh", "-c", f"ls -la {EMPTY_HOME}/.local/bin {EMPTY_HOME}/.local/state/herdr-core/default 2>&1; ps aux | grep -iE 'herdr|hc' | grep -v grep; find /tmp/r41-empty {REAL_HOME} -name 'default.sock' 2>/dev/null"], env=empty_env)
                _, diag2, _ = sh(["sh", "-c", "hc --version 2>&1; hc server status 2>&1 || true"], env=empty_env)
                (OUT / "part-a-hc-diag.txt").write_text(diag1 + "\n=== hc ===\n" + diag2 + "\n")

        gear = find_node(page(), key="settings") or find_node(page(), name_contains="Settings")
        if gear:
            tap_node(gear)
            time.sleep(0.6)
            env_tab = find_node(page(), name_contains="Environments") or find_node(page(), name_contains="Machines")
            if env_tab:
                tap_node(env_tab)
                time.sleep(0.8)
                snap("04d-empty-settings-env")

    safe("part_a", part_a_steps)
finally:
    stop_desktop(proc_a)
    if (EMPTY_HOME / ".local/bin/vibest").exists():
        sh(["vibest", "server", "stop"], env=empty_env)
    if (EMPTY_HOME / ".local/bin/hc").exists():
        sh([str(EMPTY_HOME / ".local/bin/hc"), "server", "stop"], env=empty_env)
    # Clean any stray herdr-core under REAL_HOME if Install started one there!
    sh(["sh", "-c", "pkill -f 'herdr-core' 2>/dev/null || true; rm -rf ~/.local/bin/hc ~/.local/bin/herdr-core ~/.local/state/herdr-core ~/.local/bin/vibest ~/.local/share/vibest ~/.vibest"])

# ---------------------------------------------------------------------------
# PART B: Real Linux README v0.0.12 newcomer flow in ACTUAL $HOME!
# ---------------------------------------------------------------------------
log("=== PART B: Real Linux README v0.0.12 newcomer flow in real $HOME ===")
setup_pi_config(REAL_HOME)
noah_env_no_local = make_env(REAL_HOME, pi_bin_dir, include_local_bin=False, isolated_xdg=False)

t0 = time.monotonic()
inst = subprocess.run(
    ["sh", "-c", "curl -fsSL https://vibest.dev/install.sh | sh"],
    env=noah_env_no_local,
    capture_output=True,
    text=True,
    timeout=120,
)
timings["readme_install_ms"] = int(round((time.monotonic() - t0) * 1000))
(TERM_OUT / "01-readme-install.txt").write_text(
    f"exit={inst.returncode} elapsed={timings['readme_install_ms']}ms\n--- stdout ---\n{inst.stdout}\n--- stderr ---\n{inst.stderr}\n"
)
assert inst.returncode == 0, inst.stderr

noah_env = make_env(REAL_HOME, pi_bin_dir, include_local_bin=True, isolated_xdg=False)
for rc_name in (".bashrc", ".profile"):
    with open(REAL_HOME / rc_name, "a") as f:
        f.write(f'\nexport PATH="$HOME/.local/bin:{pi_bin_dir}:$PATH"\n')
        f.write('export PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1 NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost\n')

rc, ver_out, _ = sh(["vibest", "--version"], env=noah_env)
(TERM_OUT / "02-version.txt").write_text(f"exit={rc}\n{ver_out}\n")
log(f"Installed version: {ver_out.strip()}")

# Real 100x32 PTY: bare `vibest` in ~/bookshop
master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 32, 100, 0, 0))
pty_proc = subprocess.Popen(
    ["vibest"], cwd=NOAH_REPO, env=noah_env, stdin=slave, stdout=slave, stderr=slave, close_fds=True, start_new_session=True,
)
os.close(slave)
buf = []


def drain(sec=0.3):
    end = time.monotonic() + sec
    while time.monotonic() < end:
        r, _, _ = select.select([master], [], [], 0.1)
        if r:
            try:
                chunk = os.read(master, 8192).decode("utf-8", errors="replace")
                if chunk:
                    buf.append(chunk)
            except OSError:
                break


def read_until(pattern: str, timeout: float = 45.0):
    start = time.monotonic()
    rx = re.compile(pattern, re.IGNORECASE)
    while time.monotonic() - start < timeout:
        r, _, _ = select.select([master], [], [], 0.15)
        if r:
            try:
                chunk = os.read(master, 8192).decode("utf-8", errors="replace")
                if chunk:
                    buf.append(chunk)
                    if rx.search(strip_ansi("".join(buf))):
                        return True, int(round((time.monotonic() - start) * 1000))
            except OSError:
                break
        if pty_proc.poll() is not None:
            break
    return False, int(round((time.monotonic() - start) * 1000))


ok1, timings["prompt1_ms"] = read_until(r"herdr-core|install|\[Y/n\]|\[y/N\]", 30.0)
(TERM_OUT / "03-pty-prompt1.txt").write_text(strip_ansi("".join(buf)))
log(f"Prompt 1 ok={ok1} ({timings['prompt1_ms']}ms)")
os.write(master, b"\r")

ok2, timings["prompt2_ms"] = read_until(r"coordinator|general|which agent", 60.0)
(TERM_OUT / "04-pty-prompt2.txt").write_text(strip_ansi("".join(buf)))
log(f"Prompt 2 ok={ok2} ({timings['prompt2_ms']}ms)")
os.write(master, b"\r")

t_open = time.monotonic()
session_id = None
for _ in range(90):
    drain(0.2)
    rc_ls, out_ls, _ = sh(["vibest", "ls"], env=noah_env, cwd=NOAH_REPO)
    if rc_ls == 0 and "ses_" in out_ls:
        try:
            parsed = json.loads(out_ls)
            if parsed.get("data"):
                session_id = parsed["data"][0]["sessionId"]
                if "Local" in strip_ansi("".join(buf)) or (time.monotonic() - t_open) > 6:
                    break
        except Exception:
            pass
timings["pi_open_ms"] = int(round((time.monotonic() - t_open) * 1000))
log(f"Pi opened session={session_id} ({timings['pi_open_ms']}ms)")

# 1) Send EXACT README starter prompt!
readme_prompt = "Use Vibest to start two agents that only read this project: one finds out how it is organised, the other how to get started with it. When both have reported back, give me a short summary."
t_rm = time.monotonic()
os.write(master, readme_prompt.encode("utf-8"))
time.sleep(0.5)
os.write(master, b"\r")

summary_ok, timings["readme_two_agents_ms"] = read_until(r"Summary from both read-only agents", 90.0)
log(f"README two-agent starter prompt ok={summary_ok} ({timings['readme_two_agents_ms']}ms)")
drain(2.0)

# 2) Send first real edit task to hours.md
edit_prompt = "Update Saturday hours in hours.md to 10:00–19:00 and add Sunday story hour (11:00–12:00)."
t_ed = time.monotonic()
os.write(master, edit_prompt.encode("utf-8"))
time.sleep(0.5)
os.write(master, b"\r")

edited = False
for _ in range(60):
    drain(0.25)
    content = (NOAH_REPO / "hours.md").read_text()
    if "19:00" in content and "story hour" in content:
        edited = True
        break
timings["first_edit_ms"] = int(round((time.monotonic() - t_ed) * 1000))
drain(2.5)
(TERM_OUT / "05-pty-full.txt").write_text(strip_ansi("".join(buf)))
log(f"First edit ok={edited} ({timings['first_edit_ms']}ms)")

os.close(master)
try:
    pty_proc.terminate()
    pty_proc.wait(timeout=5)
except Exception:
    pass

# Check README & getting-started commands in real PTY
for fname, cmd in [
    ("06-ls-tty.txt", "vibest ls"),
    ("07-doctor-tty.txt", "vibest doctor"),
    ("08-config-tty.txt", "vibest config"),
    ("09-upgrade-tty.txt", "vibest upgrade"),
]:
    rc, out, ms = sh(["script", "-qec", f"stty cols 100 rows 32; {cmd}", "/dev/null"], env=noah_env, cwd=NOAH_REPO, timeout=60)
    (TERM_OUT / fname).write_text(f"exit={rc} elapsed={ms}ms\n" + redact(strip_ansi(out)))
    timings[f"cmd_{fname}"] = ms

# Test vibest --continue in PTY (reattaching to running session!)
c_master, c_slave = pty.openpty()
fcntl.ioctl(c_slave, termios.TIOCSWINSZ, struct.pack("HHHH", 32, 100, 0, 0))
c_proc = subprocess.Popen(
    ["vibest", "--continue"], cwd=NOAH_REPO, env=noah_env, stdin=c_slave, stdout=c_slave, stderr=c_slave, close_fds=True, start_new_session=True,
)
os.close(c_slave)
c_buf = []
t_c = time.monotonic()
while time.monotonic() - t_c < 4.5:
    r, _, _ = select.select([c_master], [], [], 0.15)
    if r:
        try:
            c_buf.append(os.read(c_master, 8192).decode("utf-8", errors="replace"))
        except OSError:
            break
(TERM_OUT / "10-continue-tty.txt").write_text(strip_ansi("".join(c_buf)))
os.close(c_master)
try:
    c_proc.terminate()
    c_proc.wait(timeout=3)
except Exception:
    pass

# Test vibest environment invite & decode ANSI QR
t_inv = time.monotonic()
inv = subprocess.run(
    ["script", "-qec", "stty cols 100 rows 40; vibest environment invite", "/dev/null"],
    cwd=NOAH_REPO, env=noah_env, capture_output=True, text=True, timeout=30,
)
timings["invite_ms"] = int(round((time.monotonic() - t_inv) * 1000))
raw_lines = inv.stdout.replace("\r\n", "\n").replace("\r", "\n").split("\n")
qr_grid, all_sgr, qr_lines = [], set(), 0
for raw_ln in raw_lines:
    stripped = strip_ansi(raw_ln)
    if stripped and re.fullmatch(r"[ █▀▄]+", stripped):
        top, bot, sgr = parse_ansi_qr_line(raw_ln)
        all_sgr |= sgr
        if top is not None and len(top) >= 20:
            qr_lines += 1
            qr_grid.append(top); qr_grid.append(bot)
qr_decode = "no_qr_grid"
if qr_grid:
    for mode, inv_flag in [("ansi_normal", False), ("ansi_inverted", True)]:
        w, h, scale = max(len(r) for r in qr_grid), len(qr_grid), 8
        pad = 4 * scale
        img = Image.new("L", (w * scale + 2 * pad, h * scale + 2 * pad), 255)
        px = img.load()
        for y, row in enumerate(qr_grid):
            for x, dark in enumerate(row):
                if (not dark) if inv_flag else dark:
                    for dy in range(scale):
                        for dx in range(scale):
                            px[pad + x * scale + dx, pad + y * scale + dy] = 0
        qr_png = OUT / "qr-cli-rendered.png"
        img.save(qr_png)
        z = subprocess.run(["zbarimg", "--raw", "-q", str(qr_png)], capture_output=True, text=True)
        if z.returncode == 0 and z.stdout.strip():
            qr_decode = f"ok mode={mode} scheme={z.stdout.strip().split('?')[0]}"
            break
(TERM_OUT / "11-invite-tty.txt").write_text(
    f"exit={inv.returncode} elapsed={timings['invite_ms']}ms qr_lines={qr_lines} decode={qr_decode}\n" + redact(strip_ansi(inv.stdout))
)

# ---------------------------------------------------------------------------
# PART C: Open origin/main desktop client against Noah's REAL $HOME (v0.0.12)!
# ---------------------------------------------------------------------------
log("=== PART C: origin/main desktop client on Noah's public v0.0.12 home ===")
proc_c = None
try:
    proc_c, idle_ms = launch_desktop(noah_env, OUT / "desktop-noah.log")
    timings["part_c_desktop_launch_ms"] = idle_ms
    time.sleep(1.5)
    snap("05-readme-first-open")

    def step_overview_agents():
        ov = find_node(page(), name="Overview")
        if ov:
            tap_node(ov)
            time.sleep(0.8)
            snap("06-overview")
        ag = find_node(page(), name="Agents")
        if ag:
            tap_node(ag)
            time.sleep(0.8)
            snap("07-agents")

    safe("overview_agents", step_overview_agents)

    def step_chat_and_followup():
        nodes = page()
        show_chat = find_node(nodes, name="Show chat") or find_node(nodes, name_contains="Show chat")
        if not show_chat:
            coord = find_node(nodes, key_contains="session-") or find_node(nodes, name_contains="Weekend bookshop")
            if coord:
                tap_node(coord)
                time.sleep(0.8)
                show_chat = find_node(page(), name="Show chat") or find_node(page(), name_contains="Show chat")
        if show_chat:
            t0 = time.monotonic()
            tap_node(show_chat)
            time.sleep(1.0)
            timings["show_chat_ms"] = int(round((time.monotonic() - t0) * 1000))
        snap("08a-chat-initial")

        step_btn = find_node(page(), name_contains="step")
        if step_btn:
            tap_node(step_btn)
            time.sleep(0.5)
            snap("08b-chat-steps")

        model_btn = find_node(page(), name_contains="Model:") or find_node(page(), name_contains="Local")
        if model_btn and not model_btn.get("disabled"):
            tap_node(model_btn)
            time.sleep(0.5)
            snap("08c-chat-model")
            esc()

        inp = find_node(page(), key="input") or find_node(page(), role="text-input")
        if inp:
            tap_node(inp)
            time.sleep(0.2)
            t0 = time.monotonic()
            type_text("Add a note to hours.md that hot tea is served during story hour.")
            time.sleep(0.3)
            send_events([{"type": "key", "name": "Enter"}])
            end = time.monotonic() + 25
            while time.monotonic() < end:
                if "hot tea" in (NOAH_REPO / "hours.md").read_text():
                    break
                time.sleep(0.25)
            timings["desktop_chat_followup_ms"] = int(round((time.monotonic() - t0) * 1000))
            time.sleep(1.2)
            snap("08d-chat-after-followup")

    safe("chat_followup", step_chat_and_followup)

    def step_changes_and_comment():
        chg = find_node(page(), name_contains="file changed") or find_node(page(), name="Changes")
        if chg:
            t0 = time.monotonic()
            tap_node(chg)
            time.sleep(1.0)
            timings["open_changes_ms"] = int(round((time.monotonic() - t0) * 1000))
            snap("09a-changes-diff")

            plus = find_node(page(), name_contains="Comment on") or find_node(page(), key_contains="comment")
            if plus:
                tap_node(plus)
                time.sleep(0.5)
                type_text("Mention herbal tea too.")
                time.sleep(0.3)
                send_events([{"type": "key", "name": "Enter"}])
                time.sleep(0.6)
                snap("09b-changes-comment")
                send_btn = find_node(page(), name_contains="Send")
                if send_btn:
                    tap_node(send_btn)
                    time.sleep(2.5)
                    snap("09c-changes-comment-sent")

    safe("changes_comment", step_changes_and_comment)

    def step_files_library_issues_prs():
        # Open Files via "+" panel-add-button if not already in tab bar
        files_tab = find_node(page(), name="Files")
        if not files_tab:
            add_tab = find_node(page(), key="panel-add-button")
            if add_tab:
                tap_node(add_tab)
                time.sleep(0.4)
                files_item = find_node(page(), name="Files")
                if files_item:
                    tap_node(files_item)
                    time.sleep(0.8)
        else:
            tap_node(files_tab)
            time.sleep(0.8)
        snap("10a-files-root")
        readme_row = find_node(page(), name="README.md") or find_node(page(), name_contains="README.md")
        if readme_row:
            tap_node(readme_row)
            time.sleep(0.8)
            snap("10b-files-readme")
            more_btn = find_node(page(), name="File actions") or find_node(page(), name_contains="actions")
            if more_btn:
                tap_node(more_btn)
                time.sleep(0.5)
                snap("10c-files-menu")
                esc()

        for tab_name, stem in [("Issues", "12-issues"), ("PRs", "13-prs")]:
            tb = find_node(page(), name=tab_name)
            if tb:
                tap_node(tb)
                time.sleep(0.7)
                snap(stem)

    safe("tabs", step_files_library_issues_prs)

    def step_add_project_one():
        add_btn = find_node(page(), key="add-project") or find_node(page(), name_contains="Add project")
        if add_btn:
            tap_node(add_btn)
            time.sleep(0.8)
            snap("14-add-project-one")
            esc()

    safe("add_project_one", step_add_project_one)

    def step_settings_and_phone_qr():
        gear = find_node(page(), key="settings") or find_node(page(), name_contains="Settings")
        if gear:
            tap_node(gear)
            time.sleep(0.7)
            snap("15a-settings-look")
            alerts = find_node(page(), name="Alerts")
            if alerts:
                tap_node(alerts)
                time.sleep(0.6)
                snap("15b-settings-alerts")
            envs = find_node(page(), name="Environments") or find_node(page(), name="Machines")
            if envs:
                tap_node(envs)
                time.sleep(0.8)
                snap("15c-settings-environments")

                conn = find_node(page(), key="connect-phone") or find_node(page(), name_contains="Connect")
                if conn:
                    t0 = time.monotonic()
                    tap_node(conn)
                    time.sleep(3.5)
                    timings["desktop_connect_qr_ms"] = int(round((time.monotonic() - t0) * 1000))
                    qr_pic = snap("15d-settings-phone-qr")
                    z = subprocess.run(["zbarimg", "--raw", "-q", str(qr_pic)], capture_output=True, text=True)
                    log(f"Desktop QR zbarimg rc={z.returncode} decoded={bool(z.stdout.strip())}")
                    (OUT / "desktop-qr-decode.txt").write_text(
                        f"rc={z.returncode} scheme={z.stdout.strip().split('?')[0] if z.stdout.strip() else 'none'}\n"
                    )
                    copy_btn = find_node(page(), name_contains="Copy link")
                    if copy_btn:
                        tap_node(copy_btn)
                        time.sleep(0.6)
                        snap("15e-settings-phone-copied")
                    esc()
            esc()

    safe("settings_phone_qr", step_settings_and_phone_qr)

    def step_attention_page():
        sh(["vibest", "attention", "open", "Should Sunday story hour also include a short book swap?"], env=noah_env, cwd=NOAH_REPO)
        time.sleep(1.2)
        att_btn = find_node(page(), key="attention") or find_node(page(), name_contains="Attention")
        if att_btn:
            tap_node(att_btn)
            time.sleep(0.9)
            snap("16a-attention-list")
            row = find_node(page(), name_contains="book swap")
            if row:
                tap_node(row)
                time.sleep(0.9)
                snap("16b-attention-page")

    safe("attention_page", step_attention_page)

    def step_draft_persistence():
        bs = find_node(page(), name_contains="bookshop")
        if bs:
            tap_node(bs)
            time.sleep(0.6)
        sc = find_node(page(), name="Show chat")
        if sc:
            tap_node(sc)
            time.sleep(0.6)
        inp = find_node(page(), key="input") or find_node(page(), role="text-input")
        if inp:
            tap_node(inp)
            time.sleep(0.2)
            type_text("Hold on, also check holiday closure dates.")
            time.sleep(0.5)
            snap("17a-draft-before-quit")

    safe("draft_before", step_draft_persistence)
finally:
    stop_desktop(proc_c)

# Relaunch desktop to verify draft survived quit/relaunch
proc_c2 = None
try:
    proc_c2, idle_ms2 = launch_desktop(noah_env, OUT / "desktop-noah-relaunch.log")
    timings["part_c_relaunch_ms"] = idle_ms2
    time.sleep(1.2)
    snap("17b-draft-after-relaunch")
finally:
    stop_desktop(proc_c2)
    rc, diff_out, _ = sh(["git", "diff"], env=noah_env, cwd=NOAH_REPO)
    (TERM_OUT / "15-final-git-diff.txt").write_text(diff_out)
    rc, ls_out, _ = sh(["vibest", "ls", "--stopped"], env=noah_env, cwd=NOAH_REPO)
    (TERM_OUT / "16-final-vibest-ls.txt").write_text(ls_out)

# ---------------------------------------------------------------------------
# PART D: Extra newcomer folder cases using installed v0.0.12 + separate VIBEST_HOME
# ---------------------------------------------------------------------------
log("=== PART D: Extra newcomer cases (0-commit repo, plain folder, no harness) ===")
EXTRA_VHOME = Path("/tmp/r41-extra-vhome")
shutil.rmtree(EXTRA_VHOME, ignore_errors=True)
extra_env = make_env(REAL_HOME, pi_bin_dir, include_local_bin=True, isolated_xdg=False, vibest_home=EXTRA_VHOME)

zero_repo = Path("/tmp/r41-drafts")
shutil.rmtree(zero_repo, ignore_errors=True)
zero_repo.mkdir()
subprocess.run(["git", "init", "-b", "main"], cwd=zero_repo, check=True)
(zero_repo / "draft.md").write_text("# Draft\n")

plain_dir = Path("/tmp/r41-flyers")
shutil.rmtree(plain_dir, ignore_errors=True)
plain_dir.mkdir()
(plain_dir / "flyer.md").write_text("# Summer Sale\n")


def run_pty_quick(cwd, env, inputs=(b"\r",), wait_s=5.0):
    m, s = pty.openpty()
    fcntl.ioctl(s, termios.TIOCSWINSZ, struct.pack("HHHH", 32, 100, 0, 0))
    p = subprocess.Popen(["vibest"], cwd=cwd, env=env, stdin=s, stdout=s, stderr=s, close_fds=True, start_new_session=True)
    os.close(s)
    b = []
    for inp in inputs:
        t = time.monotonic()
        while time.monotonic() - t < 2.5:
            r, _, _ = select.select([m], [], [], 0.15)
            if r:
                try:
                    b.append(os.read(m, 8192).decode("utf-8", errors="replace"))
                except OSError:
                    break
            if p.poll() is not None:
                break
        if p.poll() is None and inp is not None:
            try:
                os.write(m, inp)
            except OSError:
                pass
    t = time.monotonic()
    while time.monotonic() - t < wait_s:
        r, _, _ = select.select([m], [], [], 0.15)
        if r:
            try:
                b.append(os.read(m, 8192).decode("utf-8", errors="replace"))
            except OSError:
                break
        if p.poll() is not None:
            break
    rc_val = p.poll()
    os.close(m)
    try:
        p.terminate()
        p.wait(timeout=3)
    except Exception:
        pass
    return rc_val, strip_ansi("".join(b))


rc_z, out_z = run_pty_quick(zero_repo, extra_env, inputs=(b"\r",), wait_s=5.0)
(TERM_OUT / "12-zero-commit-repo.txt").write_text(f"exit={rc_z}\n{out_z}\n")

rc_p, out_p = run_pty_quick(plain_dir, extra_env, inputs=(b"\r",), wait_s=5.0)
(TERM_OUT / "13-plain-folder.txt").write_text(f"exit={rc_p}\n{out_p}\n")

EXTRA_NOAGENT_VHOME = Path("/tmp/r41-noagent-vhome")
shutil.rmtree(EXTRA_NOAGENT_VHOME, ignore_errors=True)
no_agent_env = make_env(REAL_HOME, None, include_local_bin=True, isolated_xdg=False, vibest_home=EXTRA_NOAGENT_VHOME)
rc_na, out_na = run_pty_quick(plain_dir, no_agent_env, inputs=(b"\r",), wait_s=4.0)
(TERM_OUT / "14-no-harness.txt").write_text(f"exit={rc_na}\n{out_na}\n")

sh(["vibest", "server", "stop"], env=extra_env)
sh(["vibest", "server", "stop"], env=no_agent_env)
sh(["vibest", "server", "stop"], env=noah_env)
if (REAL_HOME / ".local/bin/hc").exists():
    sh([str(REAL_HOME / ".local/bin/hc"), "server", "stop"], env=noah_env)

(OUT / "timings.json").write_text(json.dumps(timings, indent=2) + "\n")
(OUT / "walk-log.txt").write_text("\n".join(notes) + "\n")
log("Round 41 desktop + README newcomer walk finished.")
