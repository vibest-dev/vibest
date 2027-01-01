#!/usr/bin/env python3
"""Round 49 Newcomer Linux setup: exact README curl (vibest.dev/install.sh -> v0.0.12), real PTY first start, starter prompt + first edit, CLI checks, ANSI QR decode."""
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

HOME = Path.home()
ROOT = Path.cwd()
OUT = ROOT / "walk-out"
OUT.mkdir(parents=True, exist_ok=True)
REPO = HOME / "greenhouse"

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
            top_row.append(eff_bg)
            bot_row.append(eff_bg)
        elif ch == "▄":
            top_row.append(eff_bg)
            bot_row.append(eff_fg)
        elif ch == "▀":
            top_row.append(eff_fg)
            bot_row.append(eff_bg)
        elif ch == "█":
            top_row.append(eff_fg)
            bot_row.append(eff_fg)
        else:
            return None, None, sgr_seen
    return top_row, bot_row, sgr_seen


def decode_ansi_qr(raw_text: str, out_png: Path):
    qr_grid = []
    for raw_line in raw_text.splitlines():
        if any(ch in raw_line for ch in ("▄", "▀", "█")):
            top, bot, _ = parse_ansi_qr_line(raw_line)
            if top and len(top) >= 21:
                qr_grid.append(top)
                qr_grid.append(bot)
    if not qr_grid:
        return None, 0, "no_qr_lines"
    w = max(len(r) for r in qr_grid)
    h = len(qr_grid)
    scale, quiet = 8, 4
    for mode, invert in (("ansi_normal", False), ("ansi_inverted", True)):
        img = Image.new("L", ((w + 2 * quiet) * scale, (h + 2 * quiet) * scale), 255)
        px = img.load()
        for y, row in enumerate(qr_grid):
            for x in range(w):
                dark = row[x] if x < len(row) else False
                if invert:
                    dark = not dark
                val = 0 if dark else 255
                for dy in range(scale):
                    for dx in range(scale):
                        px[(x + quiet) * scale + dx, (y + quiet) * scale + dy] = val
        img.save(out_png)
        z = subprocess.run(["zbarimg", "--raw", "-q", str(out_png)], capture_output=True, text=True)
        if z.returncode == 0 and z.stdout.strip():
            return z.stdout.strip(), h // 2, f"ok mode={mode}"
    return None, h // 2, "zbarimg_failed"


timings = {}

log("1. Installing Pi 1.10.0 as Elena's existing coding agent...")
pi_prefix = HOME / "agents"
pi_prefix.mkdir(parents=True, exist_ok=True)
subprocess.run(
    ["npm", "install", "--prefix", str(pi_prefix), "--no-audit", "--no-fund", "@earendil-works/pi-coding-agent@1.10.0"],
    check=True,
)
pi_bin_dir = HOME / "existing-tools"
pi_bin_dir.mkdir(exist_ok=True)
pi_link = pi_bin_dir / "pi"
if pi_link.exists() or pi_link.is_symlink():
    pi_link.unlink()
pi_link.symlink_to(pi_prefix / "node_modules" / ".bin" / "pi")

pi_agent = HOME / ".pi" / "agent"
pi_agent.mkdir(parents=True, exist_ok=True)
(pi_agent / "models.json").write_text(json.dumps({
    "providers": {
        "local": {
            "baseUrl": "http://127.0.0.1:8931/v1",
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

log("2. Creating ~/greenhouse Git repository...")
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

model_env = {**os.environ, "PROJECT": str(REPO), "MODEL_LOG": str(OUT / "model.log"), "MODEL_PORT": "8931"}
subprocess.Popen(
    ["node", str(ROOT / "walk49" / "model.mjs")],
    env=model_env,
    stdout=open(OUT / "model-stdout.txt", "w"),
    stderr=subprocess.STDOUT,
    start_new_session=True,
)
time.sleep(1)

log("3. Running exact README curl install (https://vibest.dev/install.sh)...")
env_no_local = {k: v for k, v in os.environ.items() if k not in ("CI", "GITHUB_ACTIONS", "GITHUB_TOKEN")}
path_parts = [p for p in env_no_local.get("PATH", "").split(":") if p != str(HOME / ".local/bin")]
env_no_local["PATH"] = f"{pi_bin_dir}:" + ":".join(path_parts)
env_no_local["PI_SKIP_VERSION_CHECK"] = "1"
env_no_local["PI_OFFLINE"] = "1"
env_no_local["NO_PROXY"] = "127.0.0.1,localhost"
env_no_local["no_proxy"] = "127.0.0.1,localhost"
env_no_local["TERM"] = "xterm-256color"

t0 = time.monotonic()
inst = subprocess.run(
    ["sh", "-c", "curl -fsSL https://vibest.dev/install.sh | sh"],
    env=env_no_local,
    capture_output=True,
    text=True,
    timeout=120,
)
timings["readme_install_ms"] = round((time.monotonic() - t0) * 1000)
(OUT / "01-readme-install.txt").write_text(
    f"exit={inst.returncode} elapsed={timings['readme_install_ms']}ms\n--- stdout ---\n{inst.stdout}\n--- stderr ---\n{inst.stderr}\n"
)
assert inst.returncode == 0, inst.stderr

env = dict(env_no_local)
env["PATH"] = f"{HOME / '.local/bin'}:{env_no_local['PATH']}"
for rc in (".bashrc", ".profile"):
    with open(HOME / rc, "a") as f:
        f.write(f'\nexport PATH="{HOME / ".local/bin"}:{pi_bin_dir}:$PATH"\n')
        f.write('export PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1 NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost\n')

ver = subprocess.run(["vibest", "--version"], env=env, capture_output=True, text=True)
(OUT / "02-version.txt").write_text(ver.stdout + ver.stderr)
log(f"Installed: {ver.stdout.strip()} in {timings['readme_install_ms']} ms")

log("4. Running bare `vibest` in real 100x32 PTY...")
master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 32, 100, 0, 0))
proc = subprocess.Popen(
    ["vibest"], cwd=REPO, env=env, stdin=slave, stdout=slave, stderr=slave, close_fds=True, start_new_session=True,
)
os.close(slave)
buf = []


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
            except OSError:
                break
        if rx.search(strip_ansi("".join(buf))):
            return True
    return False


def drain(secs: float = 1.0):
    end = time.monotonic() + secs
    while time.monotonic() < end:
        r, _, _ = select.select([master], [], [], 0.1)
        if r:
            try:
                chunk = os.read(master, 8192).decode("utf-8", errors="replace")
                if chunk:
                    buf.append(chunk)
            except OSError:
                break


t_p1 = time.monotonic()
assert read_until(r"herdr-core|install|\[Y/n\]|Choose", 30), "No first prompt:\n" + strip_ansi("".join(buf))
timings["prompt1_ms"] = round((time.monotonic() - t_p1) * 1000)
(OUT / "03a-prompt1.txt").write_text(strip_ansi("".join(buf)))
os.write(master, b"\r")

t_p2 = time.monotonic()
assert read_until(r"Choose \[1\]|coordinator|general", 60), "No role prompt:\n" + strip_ansi("".join(buf))
timings["prompt2_ms"] = round((time.monotonic() - t_p2) * 1000)
(OUT / "03b-prompt2.txt").write_text(strip_ansi("".join(buf)))
os.write(master, b"\r")

t_open = time.monotonic()
opened = read_until(r"\blocal\b|pi v|esc to", 60)
timings["pi_open_ms"] = round((time.monotonic() - t_open) * 1000)
drain(2.0)
(OUT / "03c-pi-open.txt").write_text(strip_ansi("".join(buf))[-4000:])
log(f"Pi opened={opened} prompt1={timings['prompt1_ms']}ms prompt2={timings['prompt2_ms']}ms open={timings['pi_open_ms']}ms")

# Wait for coordinator session to register
coord_id = None
for _ in range(40):
    r = subprocess.run(["vibest", "ls", "--json"], cwd=REPO, env=env, capture_output=True, text=True)
    if r.returncode == 0 and r.stdout.strip():
        try:
            data = json.loads(r.stdout)
            rows = data if isinstance(data, list) else data.get("data", data.get("sessions", []))
            if rows:
                coord_id = rows[0].get("sessionId") or rows[0].get("id")
                if coord_id:
                    break
        except Exception:
            pass
    time.sleep(0.5)
assert coord_id, "Coordinator session did not register"
log(f"Coordinator session: {coord_id}")

log("5. Typing exact README two-agent starter prompt into PTY...")
starter = "Use Vibest to start two agents that only read this project: one finds out how it is organised, the other how to get started with it. When both have reported back, give me a short summary."
t_starter = time.monotonic()
os.write(master, starter.encode("utf-8"))
time.sleep(0.4)
os.write(master, b"\r")

summary_ok = read_until(r"Summary from both agents", 90)
timings["starter_summary_ms"] = round((time.monotonic() - t_starter) * 1000)
drain(1.5)
(OUT / "04-starter-pty.txt").write_text(strip_ansi("".join(buf))[-5000:])
log(f"Starter summary_ok={summary_ok} in {timings['starter_summary_ms']} ms")

log("6. Asking coordinator for first real edit to schedule.md...")
t_edit = time.monotonic()
os.write(master, b"Update Saturday hours in schedule.md to 09:00-19:00 and add Saturday seed swap 14:00-15:00.")
time.sleep(0.4)
os.write(master, b"\r")
edit_ok = False
end = time.monotonic() + 45
while time.monotonic() < end:
    drain(0.3)
    if "seed swap" in (REPO / "schedule.md").read_text():
        edit_ok = True
        break
timings["first_edit_ms"] = round((time.monotonic() - t_edit) * 1000)
drain(1.5)
(OUT / "05-first-edit-pty.txt").write_text(strip_ansi("".join(buf))[-4000:])
assert edit_ok, "schedule.md was not edited:\n" + (REPO / "schedule.md").read_text()
log(f"First edit done in {timings['first_edit_ms']} ms")

# Detach PTY gracefully (Ctrl-C twice won't kill hc session? Just close master after waiting)
os.close(master)
try:
    proc.terminate()
    proc.wait(timeout=5)
except Exception:
    proc.kill()

log("7. Running newcomer CLI checks (ls, doctor, config, upgrade, attention, edge cases)...")
for fname, cmd in [
    ("06-ls.txt", ["vibest", "ls"]),
    ("07-doctor.txt", ["vibest", "doctor"]),
    ("08-config.txt", ["vibest", "config"]),
    ("09-upgrade.txt", ["vibest", "upgrade"]),
    ("10-git-diff-before-phone.txt", ["git", "diff"]),
]:
    r = subprocess.run(cmd, cwd=REPO, env=env, capture_output=True, text=True, timeout=45)
    (OUT / fname).write_text(f"exit={r.returncode}\n{r.stdout}{r.stderr}")

# Open one unasked Attention item to verify #2160 unasked title on Android
att = subprocess.run(
    ["vibest", "attention", "open", "Should Sunday potting workshop require advance signup?"],
    cwd=REPO, env=env, capture_output=True, text=True, timeout=30,
)
(OUT / "10b-attention-open.txt").write_text(f"exit={att.returncode}\n{att.stdout}{att.stderr}")

# Stop one helper (Nursery layout) if still open, so we see finished/earlier behavior on phone too
ls_json = subprocess.run(["vibest", "ls", "--json"], cwd=REPO, env=env, capture_output=True, text=True)
(OUT / "06b-ls-json.json").write_text(ls_json.stdout)

# Edge case 1: 0-commit repo
zero_repo = HOME / "drafts-zero"
zero_repo.mkdir(exist_ok=True)
subprocess.run(["git", "init", "-b", "main"], cwd=zero_repo, check=True)
m0, s0 = pty.openpty()
fcntl.ioctl(s0, termios.TIOCSWINSZ, struct.pack("HHHH", 32, 100, 0, 0))
p0 = subprocess.Popen(["vibest"], cwd=zero_repo, env=env, stdin=s0, stdout=s0, stderr=s0, close_fds=True, start_new_session=True)
os.close(s0)
b0 = []
end = time.monotonic() + 15
while time.monotonic() < end:
    r, _, _ = select.select([m0], [], [], 0.2)
    if r:
        try:
            b0.append(os.read(m0, 4096).decode("utf-8", errors="replace"))
        except OSError:
            break
    if re.search(r"Choose \[1\]", strip_ansi("".join(b0))):
        os.write(m0, b"\r")
        break
time.sleep(3)
while True:
    r, _, _ = select.select([m0], [], [], 0.1)
    if not r:
        break
    try:
        b0.append(os.read(m0, 4096).decode("utf-8", errors="replace"))
    except OSError:
        break
(OUT / "12-zero-commit-repo.txt").write_text(strip_ansi("".join(b0))[-3000:])
os.close(m0)
p0.terminate()
# Stop zero-repo sessions so phone focuses on greenhouse
subprocess.run(["vibest", "ls"], cwd=zero_repo, env=env, capture_output=True, text=True)

# Edge case 2: plain folder (no git)
plain_dir = HOME / "flyers-plain"
plain_dir.mkdir(exist_ok=True)
(plain_dir / "poster.txt").write_text("Spring seed swap flyer\n")
m1, s1 = pty.openpty()
fcntl.ioctl(s1, termios.TIOCSWINSZ, struct.pack("HHHH", 32, 100, 0, 0))
p1 = subprocess.Popen(["vibest"], cwd=plain_dir, env=env, stdin=s1, stdout=s1, stderr=s1, close_fds=True, start_new_session=True)
os.close(s1)
b1 = []
end = time.monotonic() + 15
while time.monotonic() < end:
    r, _, _ = select.select([m1], [], [], 0.2)
    if r:
        try:
            b1.append(os.read(m1, 4096).decode("utf-8", errors="replace"))
        except OSError:
            break
    if re.search(r"Choose \[1\]", strip_ansi("".join(b1))):
        os.write(m1, b"\r")
        break
time.sleep(3)
while True:
    r, _, _ = select.select([m1], [], [], 0.1)
    if not r:
        break
    try:
        b1.append(os.read(m1, 4096).decode("utf-8", errors="replace"))
    except OSError:
        break
(OUT / "13-plain-folder.txt").write_text(strip_ansi("".join(b1))[-3000:])
os.close(m1)
p1.terminate()

# Edge case 3: missing harness
no_h_env = dict(env)
no_h_env["PATH"] = f"{HOME / '.local/bin'}:/usr/bin:/bin"
no_h_env["VIBEST_HOME"] = str(Path("/tmp/r49-no-harness"))
no_h = subprocess.run(["vibest"], cwd=REPO, env=no_h_env, input="\n\n", capture_output=True, text=True, timeout=20)
(OUT / "14-no-harness.txt").write_text(f"exit={no_h.returncode}\n{no_h.stdout}{no_h.stderr}")

# Remove edge-case projects from Elena's server so Android sees a clean single-project newcomer experience
for extra_dir in (zero_repo, plain_dir):
    r = subprocess.run(["vibest", "ls", "--json"], cwd=extra_dir, env=env, capture_output=True, text=True)
    if r.returncode == 0 and r.stdout.strip():
        try:
            rows = json.loads(r.stdout)
            rows = rows if isinstance(rows, list) else rows.get("data", rows.get("sessions", []))
            for row in rows:
                sid = row.get("sessionId") or row.get("id")
                if sid:
                    subprocess.run(["vibest", "archive", sid], cwd=extra_dir, env=env, capture_output=True, text=True)
        except Exception:
            pass
    pj = subprocess.run(["vibest", "project", "ls", "--json"], cwd=REPO, env=env, capture_output=True, text=True)
    if pj.returncode == 0 and pj.stdout.strip():
        try:
            prows = json.loads(pj.stdout)
            prows = prows if isinstance(prows, list) else prows.get("data", prows.get("projects", []))
            for p in prows:
                pid = p.get("projectId") or p.get("id")
                if p.get("path") == str(extra_dir) and pid:
                    subprocess.run(["vibest", "project", "remove", pid], cwd=REPO, env=env, capture_output=True, text=True)
        except Exception:
            pass

log("8. Generating phone invite via `vibest environment invite` in 100x40 PTY...")
mi, si = pty.openpty()
fcntl.ioctl(si, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 100, 0, 0))
t_inv = time.monotonic()
pi = subprocess.Popen(["vibest", "environment", "invite"], cwd=REPO, env=env, stdin=si, stdout=si, stderr=si, close_fds=True, start_new_session=True)
os.close(si)
inv_chunks = []
end = time.monotonic() + 30
while time.monotonic() < end:
    r, _, _ = select.select([mi], [], [], 0.2)
    if r:
        try:
            chunk = os.read(mi, 16384).decode("utf-8", errors="replace")
            if chunk:
                inv_chunks.append(chunk)
        except OSError:
            break
    if pi.poll() is not None:
        while True:
            r, _, _ = select.select([mi], [], [], 0.1)
            if not r:
                break
            try:
                inv_chunks.append(os.read(mi, 16384).decode("utf-8", errors="replace"))
            except OSError:
                break
        break
os.close(mi)
timings["invite_ms"] = round((time.monotonic() - t_inv) * 1000)
inv_raw = "".join(inv_chunks)
decoded_link, qr_lines, qr_status = decode_ansi_qr(inv_raw, OUT / "qr-rendered.png")
stripped_inv = strip_ansi(inv_raw)
cmd_m = re.search(r"(vibest environment join \S+)", stripped_inv)
(OUT / "11-invite-tty.txt").write_text(
    f"exit={pi.returncode} elapsed={timings['invite_ms']}ms qr_lines={qr_lines} decode={qr_status}\n"
    f"scheme={(decoded_link or '').split('?')[0]}\n" + redact(stripped_inv)
)
assert decoded_link and decoded_link.startswith("vibest://connect"), f"Failed to decode ANSI QR: {qr_status}\n{redact(stripped_inv)}"
(OUT / "invite-secret.txt").write_text(decoded_link)
if cmd_m:
    (OUT / "invite-cmd-secret.txt").write_text(cmd_m.group(1))
else:
    (OUT / "invite-cmd-secret.txt").write_text("")

(OUT / "linux-timings.json").write_text(json.dumps(timings, indent=2))
log(f"Linux setup complete! Decoded QR ({qr_status}), timings={timings}")
