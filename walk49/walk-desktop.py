#!/usr/bin/env python3
"""Round 49 Newcomer Desktop + README v0.0.12 walk (origin/main desktop + public v0.0.12).
Part A: Clean newcomer home without herdr-core (XDG_RUNTIME_DIR unset) -> click Install (verifying F242 #2108).
Part B: Real README v0.0.12 CLI walk in ~/greenhouse (with ~/.nvm dotfile repo for F245 #2107) -> open origin/main desktop client.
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
HOME = Path.home()
OUT = ROOT / "walk-out"
TERM_OUT = OUT / "terminal"
OUT.mkdir(parents=True, exist_ok=True)
TERM_OUT.mkdir(parents=True, exist_ok=True)

PICS_ROOT = Path("/tmp/r49-pics-root")
PICS = PICS_ROOT / "pictures"
PICS.mkdir(parents=True, exist_ok=True)
SOCK = "/tmp/r49-desktop.sock"
DESKTOP_BIN = ROOT / "packages/desktop/target/debug/vibest-desktop"

ANSI = re.compile(r"\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])")
SGR = re.compile(r"\x1b\[([0-9;]*)m")


def strip_ansi(s: str) -> str:
    return ANSI.sub("", s).replace("\r\n", "\n").replace("\r", "\n")


def redact(s: str) -> str:
    s = re.sub(r"link=[^\s\"']+", "link=<REDACTED>", s)
    s = re.sub(r"vbi1_\S+", "vbi1_<REDACTED>", s)
    return s


def log(msg: str):
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)


def sh(args, *, env=None, cwd=None, timeout=60):
    try:
        r = subprocess.run(args, env=env, cwd=cwd, capture_output=True, text=True, timeout=timeout)
        return r.returncode, r.stdout, r.stderr
    except subprocess.TimeoutExpired as e:
        return 124, (e.stdout or ""), (e.stderr or "timeout")
    except FileNotFoundError as e:
        return 127, "", str(e)


def rune(cmd, *words, timeout=20):
    rc, out, err = sh(["rune", "inspect", cmd, "--socket", SOCK, "--compact", *words], timeout=timeout)
    if rc != 0:
        raise RuntimeError(f"rune {cmd} failed ({rc}): {(err or out).strip()}")
    return json.loads(out) if out.strip() else {}


def page():
    def walk(node):
        yield node
        for c in node.get("children", []):
            yield from walk(c)
    return list(walk(rune("tree")["tree"]["accessibility"]))


def line(t):
    more = [t.get("role", ""), *t.get("states", []), *(["disabled"] if t.get("disabled") else [])]
    val = f' = "{t["value"][:60]}"' if isinstance(t.get("value"), str) and t["value"] else ""
    return f'{t.get("name", "")[:80]!r}{val}  key={t.get("key", "")!r}  bounds={t.get("bounds")}  ({", ".join(x for x in more if x)})'


def snap(name: str, dump=True, wait_idle_s=2):
    try:
        sh(["rune", "inspect", "wait", "--socket", SOCK, "--idle", "--timeout", str(wait_idle_s), "--compact"], timeout=wait_idle_s + 5)
    except Exception:
        pass
    png = PICS / f"{name}.png"
    rune("snap", str(png))
    if dump:
        ns = page()
        lines = [line(t) for t in ns if t.get("name") or t.get("key") or t.get("value")]
        (OUT / f"names-{name}.txt").write_text("\n".join(lines) + "\n")
    log(f"snap {name}")
    return png


def send_events(events):
    rune("input", json.dumps(events))


def find_node(ns, *, key=None, name=None, name_contains=None, key_contains=None, role=None, index=0):
    hits = []
    for n in ns:
        if key is not None and n.get("key") != key:
            continue
        if key_contains is not None and key_contains not in (n.get("key") or ""):
            continue
        if name is not None and n.get("name") != name:
            continue
        if name_contains is not None and name_contains.lower() not in (n.get("name") or "").lower():
            continue
        if role is not None and n.get("role") != role:
            continue
        hits.append(n)
    return hits[index] if len(hits) > index else None


def tap_node(node):
    role = node.get("role") or ""
    key = node.get("key") or ""
    b = node.get("bounds")
    if b and (key == "input" or "input" in role or not key):
        x, y, w, h = b
        ev = {"type": "tap", "x": x + w / 2, "y": y + h / 2}
    else:
        ev = {"type": "tap", "key": key}
    send_events([ev])


def esc():
    send_events([{"type": "key", "name": "Escape"}])
    time.sleep(0.35)


def type_text(text):
    send_events([{"type": "type", "text": text}])


def launch_desktop(env, log_path: Path, theme="light"):
    Path(SOCK).unlink(missing_ok=True)
    t0 = time.monotonic()
    logf = open(log_path, "wb")
    proc = subprocess.Popen(
        [str(DESKTOP_BIN), "--realtime", "--inspect-socket", SOCK, "--size", "1280x800", "--scale", "2", "--theme", theme],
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


timings = {}

# 0. Shared Pi 1.10.0 binary
log("=== 0. Installing Pi 1.10.0 as shared existing coding agent ===")
pi_prefix = Path("/tmp/r49-agents")
pi_prefix.mkdir(parents=True, exist_ok=True)
subprocess.run(
    ["npm", "install", "--prefix", str(pi_prefix), "--no-audit", "--no-fund", "@earendil-works/pi-coding-agent@1.10.0"],
    check=True,
)
pi_bin_dir = Path("/tmp/r49-tools")
pi_bin_dir.mkdir(exist_ok=True)
pi_link = pi_bin_dir / "pi"
if pi_link.exists() or pi_link.is_symlink():
    pi_link.unlink()
pi_link.symlink_to(pi_prefix / "node_modules" / ".bin" / "pi")

def write_pi_config(home_dir: Path, port: int):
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


# ---------------------------------------------------------------------------
# PART A: Clean newcomer home without herdr-core (XDG_RUNTIME_DIR unset!)
# Verifies F242 (#2108): Install button pins 0.1.22, no raw .sock error, New session updates cleanly
# ---------------------------------------------------------------------------
log("=== PART A: Clean newcomer desktop home (v0.0.12 + Pi, NO herdr-core, XDG_RUNTIME_DIR unset) ===")
clean_home = Path("/tmp/r49-clean")
if clean_home.exists():
    shutil.rmtree(clean_home)
clean_home.mkdir(parents=True)
write_pi_config(clean_home, 8932)

sample_repo = clean_home / "nursery-notes"
sample_repo.mkdir()
subprocess.run(["git", "init", "-b", "main"], cwd=sample_repo, check=True)
subprocess.run(["git", "config", "user.name", "Elena"], cwd=sample_repo, check=True)
subprocess.run(["git", "config", "user.email", "elena@greenhouse.example"], cwd=sample_repo, check=True)
(sample_repo / "README.md").write_text("# Nursery Notes\n\nSpring seedlings checklist.\n")
subprocess.run(["git", "add", "."], cwd=sample_repo, check=True)
subprocess.run(["git", "commit", "-m", "Init"], cwd=sample_repo, check=True)

model_a = subprocess.Popen(
    ["node", str(ROOT / "walk49/model.mjs")],
    env={**os.environ, "PROJECT": str(sample_repo), "MODEL_LOG": str(OUT / "model-a.log"), "MODEL_PORT": "8932"},
    stdout=open(OUT / "model-a-stdout.txt", "w"),
    stderr=subprocess.STDOUT,
    start_new_session=True,
)

clean_env = {k: v for k, v in os.environ.items() if k not in ("CI", "GITHUB_ACTIONS", "GITHUB_TOKEN", "XDG_RUNTIME_DIR")}
clean_env["HOME"] = str(clean_home)
clean_env["VIBEST_HOME"] = str(clean_home / ".vibest")
clean_env["XDG_STATE_HOME"] = str(clean_home / ".local/state")
clean_env["XDG_CONFIG_HOME"] = str(clean_home / ".config")
clean_env["XDG_CACHE_HOME"] = str(clean_home / ".cache")
clean_env["PATH"] = f"{clean_home / '.local/bin'}:{pi_bin_dir}:{os.environ['PATH']}"
clean_env["PI_SKIP_VERSION_CHECK"] = "1"
clean_env["PI_OFFLINE"] = "1"
clean_env["NO_PROXY"] = "127.0.0.1,localhost"
clean_env["no_proxy"] = "127.0.0.1,localhost"

inst_a = subprocess.run(["sh", "-c", "curl -fsSL https://vibest.dev/install.sh | sh"], env=clean_env, capture_output=True, text=True, timeout=120)
assert inst_a.returncode == 0, inst_a.stderr

proc_a = None
try:
    proc_a, idle_a = launch_desktop(clean_env, OUT / "desktop-part-a.log")
    timings["part_a_launch_ms"] = idle_a
    time.sleep(1.0)
    snap("01-clean-not-running")

    # Click "Start vibest"
    def step_a():
        start_btn = find_node(page(), name="Start vibest")
        if start_btn:
            t0 = time.monotonic()
            tap_node(start_btn)
            for _ in range(40):
                if find_node(page(), name="Add project") or find_node(page(), key="add-project"):
                    break
                time.sleep(0.3)
            timings["part_a_start_vibest_ms"] = round((time.monotonic() - t0) * 1000)
            time.sleep(0.8)
        snap("02-clean-empty-connected")

        # Open Add project (empty)
        add_btn = find_node(page(), key="add-project") or find_node(page(), name="Add project")
        if add_btn:
            tap_node(add_btn)
            time.sleep(0.8)
            snap("03a-empty-add-project")
            repo_row = find_node(page(), name_contains="nursery-notes")
            if repo_row:
                tap_node(repo_row)
                time.sleep(0.6)
                confirm = find_node(page(), key="folder-chooser-go")
                if confirm and not confirm.get("disabled"):
                    tap_node(confirm)
                time.sleep(1.2)
        snap("04a-clean-project-added")

        # Submit a task without herdr-core installed
        inp = find_node(page(), key="input") or find_node(page(), role="multiline-text-input")
        if inp:
            tap_node(inp)
            time.sleep(0.25)
            type_text("Check README.md")
            time.sleep(0.25)
            send_events([{"type": "key", "name": "Enter"}])
            time.sleep(2.5)
        snap("04b-clean-no-hc")

        # Click Install on New session (F242 #2108 verification!)
        inst_btn = find_node(page(), name="Install")
        if inst_btn:
            t0 = time.monotonic()
            tap_node(inst_btn)
            # Wait up to 45s for install + start to settle
            for _ in range(90):
                ns = page()
                if not find_node(ns, name="Installing…") and not find_node(ns, name="Installing..."):
                    if time.monotonic() - t0 > 4:
                        break
                time.sleep(0.5)
            timings["part_a_hc_install_ms"] = round((time.monotonic() - t0) * 1000)
            time.sleep(3.0)
            snap("04c-after-hc-install")

            # If New session is still shown without Install, try submitting again to confirm launch works
            if find_node(page(), key="input") and not find_node(page(), name="Install"):
                send_btn = find_node(page(), key_contains="start-button")
                if send_btn and not send_btn.get("disabled"):
                    tap_node(send_btn)
                    time.sleep(4.0)
                    snap("04e-after-retry-start")

            # Also inspect Settings -> Environments right after Install
            sett = find_node(page(), name="Settings") or find_node(page(), key="settings")
            if sett:
                tap_node(sett)
                time.sleep(0.6)
                envs = find_node(page(), name="Environments")
                if envs:
                    tap_node(envs)
                    time.sleep(0.8)
                snap("04d-clean-settings-env")

    safe("part_a", step_a)

    # Record hc diagnostics for Part A
    hc_bin = clean_home / ".local/bin/hc"
    diag = []
    for label, cmd in [
        ("hc_exists", ["ls", "-la", str(clean_home / ".local/bin")]),
        ("hc_version", [str(hc_bin), "--version"]),
        ("hc_status", [str(hc_bin), "server", "status"]),
        ("state_tree", ["find", str(clean_home / ".local/state"), "-maxdepth", "4"]),
        ("vibest_ls", ["vibest", "ls"]),
    ]:
        rc, o, e = sh(cmd, env=clean_env, timeout=15)
        diag.append(f"=== {label} (rc={rc}) ===\n{o}{e}")
    (OUT / "part-a-hc-diag.txt").write_text("\n".join(diag))
finally:
    stop_desktop(proc_a)
    sh([str(clean_home / ".local/bin/hc"), "server", "stop"], env=clean_env, timeout=10)
    sh(["vibest", "server", "stop"], env=clean_env, timeout=10)
    model_a.terminate()


# ---------------------------------------------------------------------------
# PART B: Real README v0.0.12 CLI walk in $HOME/greenhouse + origin/main desktop
# ---------------------------------------------------------------------------
log("=== PART B: Real README v0.0.12 flow in $HOME/greenhouse ===")
write_pi_config(HOME, 8931)

# Create fake hidden dotfile repo ~/.nvm to verify F245 (#2107) AND a normal sibling repo ~/seed-catalog
nvm_repo = HOME / ".nvm"
if not (nvm_repo / ".git").exists():
    nvm_repo.mkdir(exist_ok=True)
    subprocess.run(["git", "init", "-b", "main"], cwd=nvm_repo, check=True)
    subprocess.run(["git", "config", "user.name", "Test"], cwd=nvm_repo, check=True)
    subprocess.run(["git", "config", "user.email", "test@example.com"], cwd=nvm_repo, check=True)
    (nvm_repo / "nvm.sh").write_text("# dummy nvm\n")
    subprocess.run(["git", "add", "."], cwd=nvm_repo, check=True)
    subprocess.run(["git", "commit", "-m", "Init nvm"], cwd=nvm_repo, check=True)

sibling_repo = HOME / "seed-catalog"
if sibling_repo.exists():
    shutil.rmtree(sibling_repo)
sibling_repo.mkdir()
subprocess.run(["git", "init", "-b", "main"], cwd=sibling_repo, check=True)
subprocess.run(["git", "config", "user.name", "Elena"], cwd=sibling_repo, check=True)
subprocess.run(["git", "config", "user.email", "elena@greenhouse.example"], cwd=sibling_repo, check=True)
(sibling_repo / "README.md").write_text("# Seed Catalog\n\nHeirloom tomato and herb varieties.\n")
subprocess.run(["git", "add", "."], cwd=sibling_repo, check=True)
subprocess.run(["git", "commit", "-m", "Init seed catalog"], cwd=sibling_repo, check=True)

REPO = HOME / "greenhouse"
if REPO.exists():
    shutil.rmtree(REPO)
(REPO / "docs").mkdir(parents=True)
subprocess.run(["git", "init", "-b", "main"], cwd=REPO, check=True)
subprocess.run(["git", "config", "user.name", "Elena Rossi"], cwd=REPO, check=True)
subprocess.run(["git", "config", "user.email", "elena@greenhouse.example"], cwd=REPO, check=True)
(REPO / "README.md").write_text("# Elena's Greenhouse\n\nNeighborhood plant nursery and cafe schedule, stock list, and morning care guide.\n")
(REPO / "schedule.md").write_text(
    "# Elena's Greenhouse\n\n## Opening Hours\n\n"
    "- Monday–Friday: 09:00–18:00\n"
    "- Saturday: 09:00–17:00\n"
    "- Sunday: 10:00–16:00\n"
)
(REPO / "plants.md").write_text("# Seasonal Bench\n\n- Rosemary starts\n- Terracotta herbs\n- Variegated monstera\n")
(REPO / "docs" / "care-guide.md").write_text("# Morning Care Guide\n\n1. Open roof vents\n2. Water herb bench\n3. Mist ferns\n")
subprocess.run(["git", "add", "."], cwd=REPO, check=True)
subprocess.run(["git", "commit", "-m", "Initial greenhouse repository"], cwd=REPO, check=True)

model_b = subprocess.Popen(
    ["node", str(ROOT / "walk49/model.mjs")],
    env={**os.environ, "PROJECT": str(REPO), "MODEL_LOG": str(OUT / "model-b.log"), "MODEL_PORT": "8931"},
    stdout=open(OUT / "model-b-stdout.txt", "w"),
    stderr=subprocess.STDOUT,
    start_new_session=True,
)
time.sleep(1)

elena_env = {k: v for k, v in os.environ.items() if k not in ("CI", "GITHUB_ACTIONS", "GITHUB_TOKEN")}
path_no_local = [p for p in elena_env.get("PATH", "").split(":") if p != str(HOME / ".local/bin")]
elena_env_no_local = dict(elena_env)
elena_env_no_local["PATH"] = f"{pi_bin_dir}:" + ":".join(path_no_local)
elena_env_no_local["PI_SKIP_VERSION_CHECK"] = "1"
elena_env_no_local["PI_OFFLINE"] = "1"
elena_env_no_local["NO_PROXY"] = "127.0.0.1,localhost"
elena_env_no_local["no_proxy"] = "127.0.0.1,localhost"
elena_env_no_local["TERM"] = "xterm-256color"

t0 = time.monotonic()
inst_b = subprocess.run(["sh", "-c", "curl -fsSL https://vibest.dev/install.sh | sh"], env=elena_env_no_local, capture_output=True, text=True, timeout=120)
timings["readme_install_ms"] = round((time.monotonic() - t0) * 1000)
(TERM_OUT / "01-readme-install.txt").write_text(f"exit={inst_b.returncode} elapsed={timings['readme_install_ms']}ms\n{inst_b.stdout}{inst_b.stderr}")
assert inst_b.returncode == 0, inst_b.stderr

elena_env = dict(elena_env_no_local)
elena_env["PATH"] = f"{HOME / '.local/bin'}:{elena_env_no_local['PATH']}"

# Bare vibest in 100x32 PTY
master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 32, 100, 0, 0))
p = subprocess.Popen(["vibest"], cwd=REPO, env=elena_env, stdin=slave, stdout=slave, stderr=slave, close_fds=True, start_new_session=True)
os.close(slave)
buf = []

def read_until(pat, timeout=45.0):
    s = time.monotonic()
    rx = re.compile(pat, re.IGNORECASE)
    while time.monotonic() - s < timeout:
        r, _, _ = select.select([master], [], [], 0.15)
        if r:
            try:
                c = os.read(master, 8192).decode("utf-8", errors="replace")
                if c:
                    buf.append(c)
            except OSError:
                break
        if rx.search(strip_ansi("".join(buf))):
            return True
    return False

def drain(secs=1.0):
    e = time.monotonic() + secs
    while time.monotonic() < e:
        r, _, _ = select.select([master], [], [], 0.1)
        if r:
            try:
                c = os.read(master, 8192).decode("utf-8", errors="replace")
                if c:
                    buf.append(c)
            except OSError:
                break

t1 = time.monotonic()
assert read_until(r"herdr-core|install|\[Y/n\]|Choose", 30)
timings["prompt1_ms"] = round((time.monotonic() - t1) * 1000)
os.write(master, b"\r")

t2 = time.monotonic()
assert read_until(r"Choose \[1\]|coordinator|general", 60)
timings["prompt2_ms"] = round((time.monotonic() - t2) * 1000)
os.write(master, b"\r")

t3 = time.monotonic()
read_until(r"\blocal\b|pi v|esc to", 60)
timings["pi_open_ms"] = round((time.monotonic() - t3) * 1000)
drain(2.0)

starter = "Use Vibest to start two agents that only read this project: one finds out how it is organised, the other how to get started with it. When both have reported back, give me a short summary."
ts = time.monotonic()
os.write(master, starter.encode("utf-8"))
time.sleep(0.4)
os.write(master, b"\r")
read_until(r"Summary from both agents", 90)
timings["starter_summary_ms"] = round((time.monotonic() - ts) * 1000)
drain(1.2)

te = time.monotonic()
os.write(master, b"Update Saturday hours in schedule.md to 09:00-19:00 and add Saturday seed swap 14:00-15:00.")
time.sleep(0.4)
os.write(master, b"\r")
end = time.monotonic() + 45
while time.monotonic() < end:
    drain(0.3)
    if "seed swap" in (REPO / "schedule.md").read_text():
        break
timings["first_edit_ms"] = round((time.monotonic() - te) * 1000)
drain(1.0)
(TERM_OUT / "02-pty-transcript.txt").write_text(strip_ansi("".join(buf))[-6000:])
os.close(master)
p.terminate()

# Create one unasked Attention item to verify F244 (#2106) and F272 (#2159)
sh(["vibest", "attention", "open", "Order terracotta pots before Friday?"], cwd=REPO, env=elena_env, timeout=20)
rc, o, e = sh(["vibest", "ls"], cwd=REPO, env=elena_env, timeout=20)
(TERM_OUT / "03-ls.txt").write_text(o + e)
rc, o, e = sh(["vibest", "doctor"], cwd=REPO, env=elena_env, timeout=20)
(TERM_OUT / "04-doctor.txt").write_text(f"exit={rc}\n{o}{e}")

# ---------------------------------------------------------------------------
# PART C: Open origin/main desktop client against Elena's public v0.0.12 home!
# ---------------------------------------------------------------------------
log("=== PART C: origin/main desktop client on Elena's public v0.0.12 home ===")
proc_c = None
try:
    proc_c, idle_c = launch_desktop(elena_env, OUT / "desktop-elena.log")
    timings["part_c_launch_ms"] = idle_c
    time.sleep(1.5)
    snap("05-readme-first-open")

    def step_overview_agents():
        ov = find_node(page(), name="Overview")
        if ov:
            tap_node(ov)
            time.sleep(0.7)
            snap("06-overview")
        ag = find_node(page(), name="Agents")
        if ag:
            tap_node(ag)
            time.sleep(0.7)
            snap("07-agents")

    safe("overview_agents", step_overview_agents)

    def step_chat_followup():
        nodes = page()
        show_chat = find_node(nodes, name="Show chat") or find_node(nodes, name_contains="Show chat")
        if show_chat:
            t0 = time.monotonic()
            tap_node(show_chat)
            time.sleep(1.0)
            timings["show_chat_ms"] = round((time.monotonic() - t0) * 1000)
        snap("08a-chat-initial")

        # Model menu in Chat
        model_btn = find_node(page(), name_contains="Local")
        if model_btn and not model_btn.get("disabled"):
            tap_node(model_btn)
            time.sleep(0.5)
            snap("08b-chat-model-menu")
            esc()

        # Send Chat follow-up edit
        inp = find_node(page(), key="input") or find_node(page(), role="text-input")
        if inp:
            tap_node(inp)
            time.sleep(0.25)
            t0 = time.monotonic()
            type_text("Mention in schedule.md that free potting soil is included at the Saturday seed swap.")
            time.sleep(0.25)
            send_events([{"type": "key", "name": "Enter"}])
            end = time.monotonic() + 30
            while time.monotonic() < end:
                if "free potting soil" in (REPO / "schedule.md").read_text():
                    break
                time.sleep(0.25)
            timings["desktop_chat_followup_ms"] = round((time.monotonic() - t0) * 1000)
            time.sleep(1.2)
            snap("08c-chat-after-followup")

    safe("chat_followup", step_chat_followup)

    def step_changes():
        chg = find_node(page(), name_contains="file changed") or find_node(page(), name="Changes")
        if chg:
            t0 = time.monotonic()
            tap_node(chg)
            time.sleep(1.0)
            timings["open_changes_ms"] = round((time.monotonic() - t0) * 1000)
            snap("09a-changes-diff")

    safe("changes", step_changes)

    def step_tabs_and_attention():
        # Issues tab + New issue (#2159)
        iss = find_node(page(), name="Issues")
        if iss:
            tap_node(iss)
            time.sleep(0.7)
            snap("10a-issues")
            ni = find_node(page(), name="New issue")
            if ni:
                tap_node(ni)
                time.sleep(0.5)
                snap("10b-new-issue")
                esc()
        # Project Attention tab (#2145 / #2159)
        att = find_node(page(), name="Attention") or find_node(page(), name_contains="Attention")
        if att:
            tap_node(att)
            time.sleep(0.7)
            snap("11a-project-attention")
        # Global Attention in sidebar
        ns = page()
        g_att = find_node(ns, key="attention") or find_node(ns, name_contains="Attention", index=0)
        if g_att:
            tap_node(g_att)
            time.sleep(0.7)
            snap("11b-global-attention")

    safe("tabs_attention", step_tabs_and_attention)

    def step_add_project_and_new_session():
        # Return to greenhouse project first
        gh = find_node(page(), name_contains="greenhouse")
        if gh:
            tap_node(gh)
            time.sleep(0.6)

        # Add project (verify ~/.nvm hidden per F245 #2107 and seed-catalog suggested)
        add_btn = find_node(page(), key="add-project") or find_node(page(), name="Add project")
        if add_btn:
            tap_node(add_btn)
            time.sleep(0.8)
            snap("12-add-project-suggestions")
            esc()

        # New session Role popup width (verify F246 #2108)
        role_btn = find_node(page(), key="start-role") or find_node(page(), name_contains="Choose role")
        if not role_btn:
            new_sess = find_node(page(), key_contains="new-session") or find_node(page(), name_contains="New session")
            if new_sess:
                tap_node(new_sess)
                time.sleep(0.7)
                role_btn = find_node(page(), key="start-role") or find_node(page(), name_contains="Choose role")
        if role_btn:
            tap_node(role_btn)
            time.sleep(0.5)
            snap("13-new-session-role-popup")
            esc()

    safe("add_project_new_session", step_add_project_and_new_session)

    def step_settings_and_qr():
        sett = find_node(page(), key="settings") or find_node(page(), name="Settings")
        if sett:
            tap_node(sett)
            time.sleep(0.7)
            snap("14a-settings-look")
            envs = find_node(page(), key="settings-environments") or find_node(page(), name="Environments")
            if envs:
                tap_node(envs)
                time.sleep(0.7)
                snap("14b-settings-environments")
                conn = find_node(page(), key="connect-phone") or find_node(page(), name_contains="Connect")
                if conn:
                    t0 = time.monotonic()
                    tap_node(conn)
                    for _ in range(30):
                        if find_node(page(), name="Copy link"):
                            break
                        time.sleep(0.3)
                    timings["desktop_qr_ms"] = round((time.monotonic() - t0) * 1000)
                    time.sleep(0.7)
                    qr_png = snap("14c-settings-phone-qr")
                    z = subprocess.run(["zbarimg", "--raw", "-q", str(qr_png)], capture_output=True, text=True)
                    dec_scheme = z.stdout.strip().split("?")[0] if z.returncode == 0 else ""
                    (OUT / "desktop-qr-decode.txt").write_text(f"rc={z.returncode} scheme={dec_scheme}\n")
                    copy_btn = find_node(page(), name="Copy link")
                    if copy_btn:
                        tap_node(copy_btn)
                        time.sleep(0.5)
                        snap("14d-settings-phone-copied")
                    esc()
            esc()

    safe("settings_qr", step_settings_and_qr)

    # Draft persistence across quit/relaunch
    def step_draft():
        coord = find_node(page(), name_contains="Greenhouse") or find_node(page(), key_contains="session-")
        if coord:
            tap_node(coord)
            time.sleep(0.7)
        show_chat = find_node(page(), name="Show chat")
        if show_chat:
            tap_node(show_chat)
            time.sleep(0.7)
        inp = find_node(page(), key="input") or find_node(page(), role="text-input")
        if inp:
            tap_node(inp)
            time.sleep(0.25)
            type_text("Hold on, also check frost dates for basil.")
            time.sleep(0.5)
            snap("15a-draft-before-quit")

    safe("draft_before", step_draft)
finally:
    stop_desktop(proc_c)

# Relaunch to verify draft survived
proc_d = None
try:
    proc_d, _ = launch_desktop(elena_env, OUT / "desktop-elena-relaunch.log")
    time.sleep(1.2)
    snap("15b-draft-after-relaunch")
finally:
    stop_desktop(proc_d)
    sh([str(HOME / ".local/bin/hc"), "server", "stop"], env=elena_env, timeout=10)
    sh(["vibest", "server", "stop"], env=elena_env, timeout=10)
    model_b.terminate()

(OUT / "desktop-timings.json").write_text(json.dumps(timings, indent=2))
log(f"Desktop newcomer walk complete! Timings: {timings}")
