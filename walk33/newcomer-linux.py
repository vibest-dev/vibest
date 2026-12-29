#!/usr/bin/env python3
"""Newcomer Linux terminal walk: exact README curl install (v0.0.12), real PTY first start, first task, doctor, invite QR check."""
import fcntl
import json
import os
import pty
import re
import select
import shutil
import signal
import struct
import subprocess
import sys
import termios
import time
from pathlib import Path

from PIL import Image

HOME = Path.home()
ROOT = Path.cwd()
OUT = ROOT / "walk-out"
OUT.mkdir(parents=True, exist_ok=True)
REPO = HOME / "bike-shop"

ANSI = re.compile(r"\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])")
def strip_ansi(s: str) -> str:
    return ANSI.sub("", s).replace("\r\n", "\n").replace("\r", "\n")

def log(msg: str):
    print(f"[{time.strftime('%H:%M:%S')}] {msg}", flush=True)

timings = {}

# 1. Pre-install Pi (newcomer already uses Pi) and start local scripted model
log("Installing Pi 1.10.0 as existing coding agent...")
pi_prefix = HOME / "agents"
pi_prefix.mkdir(parents=True, exist_ok=True)
subprocess.run(
    ["npm", "install", "--prefix", str(pi_prefix), "--no-audit", "--no-fund", "@earendil-works/pi-coding-agent@1.10.0"],
    check=True,
)
# Put Pi on a directory already on PATH (/usr/local/bin or $HOME/bin) so ~/.local/bin is NOT yet on PATH during curl install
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
            "models": [{
                "id": "local",
                "name": "Local",
                "contextWindow": 200000,
                "maxTokens": 8000,
                "reasoning": True,
                "input": ["text", "image"],
            }],
        }
    }
}))
(pi_agent / "settings.json").write_text(json.dumps({
    "defaultProvider": "local",
    "defaultModel": "local",
    "quietStartup": True,
}))

# Create committed bike-shop repo
if REPO.exists():
    shutil.rmtree(REPO)
REPO.mkdir(parents=True)
subprocess.run(["git", "init", "-b", "main"], cwd=REPO, check=True)
subprocess.run(["git", "config", "user.name", "Maya Chen"], cwd=REPO, check=True)
subprocess.run(["git", "config", "user.email", "maya@bikeshop.example"], cwd=REPO, check=True)
(REPO / "README.md").write_text("# Maya's Bike Shop\n\nNeighborhood bicycle tune-ups and repairs.\n")
(REPO / "hours.md").write_text(
    "# Maya's Bike Shop\n\n## Tune-up Hours\n\n"
    "- Monday–Friday: 09:00–18:00\n"
    "- Saturday: 09:00–15:00\n"
    "- Sunday: Closed\n"
)
subprocess.run(["git", "add", "."], cwd=REPO, check=True)
subprocess.run(["git", "commit", "-m", "Initial bike shop hours"], cwd=REPO, check=True)

# Start scripted model
model_env = {**os.environ, "PROJECT": str(REPO), "MODEL_LOG": str(OUT / "model.log"), "MODEL_PORT": "8931"}
subprocess.Popen(
    ["node", str(ROOT / "walk33" / "model.mjs")],
    env=model_env,
    stdout=open(OUT / "model-stdout.txt", "w"),
    stderr=subprocess.STDOUT,
    start_new_session=True,
)
time.sleep(1)

# 2. Exact README curl install WITHOUT ~/.local/bin on PATH first
env_no_local = {
    k: v for k, v in os.environ.items()
    if k not in ("CI", "GITHUB_ACTIONS", "GITHUB_TOKEN")
}
path_parts = [p for p in env_no_local.get("PATH", "").split(":") if p != str(HOME / ".local/bin")]
env_no_local["PATH"] = f"{pi_bin_dir}:" + ":".join(path_parts)
env_no_local["PI_SKIP_VERSION_CHECK"] = "1"
env_no_local["PI_OFFLINE"] = "1"
env_no_local["NO_PROXY"] = "127.0.0.1,localhost"
env_no_local["no_proxy"] = "127.0.0.1,localhost"
env_no_local["TERM"] = "xterm-256color"

log("Running exact README curl install (without ~/.local/bin on PATH)...")
t0 = time.monotonic()
inst = subprocess.run(
    ["sh", "-c", "curl -fsSL https://github.com/vibest-dev/vibest/releases/latest/download/install.sh | sh"],
    env=env_no_local,
    capture_output=True,
    text=True,
    timeout=120,
)
timings["readme_install_ms"] = round((time.monotonic() - t0) * 1000)
(OUT / "01-readme-install.txt").write_text(
    f"exit={inst.returncode} elapsed={timings['readme_install_ms']}ms\n--- stdout ---\n{inst.stdout}\n--- stderr ---\n{inst.stderr}\n"
)
log(f"README install exit={inst.returncode} in {timings['readme_install_ms']}ms")
assert inst.returncode == 0, f"README install failed: {inst.stderr}"

# Follow README PATH instruction: add ~/.local/bin to PATH (and ~/.bashrc so shells spawned by hc also have Pi & vibest)
env = dict(env_no_local)
env["PATH"] = f"{HOME / '.local/bin'}:{env_no_local['PATH']}"
with open(HOME / ".bashrc", "a") as f:
    f.write(f'\nexport PATH="{HOME / ".local/bin"}:{pi_bin_dir}:$PATH"\n')
    f.write('export PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1 NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost\n')
with open(HOME / ".profile", "a") as f:
    f.write(f'\nexport PATH="{HOME / ".local/bin"}:{pi_bin_dir}:$PATH"\n')
    f.write('export PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1 NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost\n')

ver = subprocess.run(["vibest", "--version"], env=env, capture_output=True, text=True)
(OUT / "02-version.txt").write_text(ver.stdout + ver.stderr)
log(f"Installed version: {(ver.stdout + ver.stderr).strip()}")

# 3. Run bare `vibest` in a real 100x32 PTY in ~/bike-shop
log("Starting bare `vibest` in real 100x32 PTY...")
master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 32, 100, 0, 0))
proc = subprocess.Popen(
    ["vibest"],
    cwd=REPO,
    env=env,
    stdin=slave,
    stdout=slave,
    stderr=slave,
    close_fds=True,
    start_new_session=True,
)
os.close(slave)

buf = []
def read_until(pattern: str, timeout: float = 45.0) -> tuple[bool, float]:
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
                        return True, round((time.monotonic() - start) * 1000)
            except OSError:
                break
        if proc.poll() is not None:
            break
    return False, round((time.monotonic() - start) * 1000)

# Prompt 1: herdr-core install prompt
ok1, ms1 = read_until(r"herdr-core|install|\[Y/n\]|\[y/N\]|Enter", 30.0)
timings["prompt1_ms"] = ms1
(OUT / "03-pty-prompt1.txt").write_text(strip_ansi("".join(buf)))
log(f"Prompt 1 matched={ok1} in {ms1}ms")
os.write(master, b"\r")

# Prompt 2: role prompt (coordinator / general)
ok2, ms2 = read_until(r"coordinator|general|which agent|role", 45.0)
timings["prompt2_ms"] = ms2
(OUT / "04-pty-prompt2.txt").write_text(strip_ansi("".join(buf)))
log(f"Prompt 2 matched={ok2} in {ms2}ms")
# Press Enter to accept default (coordinator) as README instructs ("Press Enter at each question")
os.write(master, b"\r")

# Wait for Pi to open and vibest ls to show the session
t_open = time.monotonic()
session_id = None
for _ in range(90):
    r, _, _ = select.select([master], [], [], 0.25)
    if r:
        try:
            buf.append(os.read(master, 8192).decode("utf-8", errors="replace"))
        except OSError:
            pass
    ls_res = subprocess.run(["vibest", "ls"], cwd=REPO, env=env, capture_output=True, text=True)
    if ls_res.returncode == 0 and "ses_" in ls_res.stdout:
        try:
            parsed = json.loads(ls_res.stdout)
            if parsed.get("data"):
                session_id = parsed["data"][0]["sessionId"]
                if "Local" in strip_ansi("".join(buf)) or (time.monotonic() - t_open) > 6:
                    break
        except Exception:
            pass
    time.sleep(0.25)

timings["pi_open_ms"] = round((time.monotonic() - t_open) * 1000)
(OUT / "05-pty-pi-open.txt").write_text(strip_ansi("".join(buf)))
log(f"Pi opened session_id={session_id} in {timings['pi_open_ms']}ms")

# Type Maya's first task directly into the PTY!
task_text = "Update Saturday tune-up hours in hours.md to 17:00 and add a free flat-tire check line."
t_send = time.monotonic()
os.write(master, task_text.encode("utf-8"))
time.sleep(0.4)
os.write(master, b"\r")

# Wait until hours.md has 17:00 and flat-tire
edited = False
for _ in range(60):
    r, _, _ = select.select([master], [], [], 0.25)
    if r:
        try:
            buf.append(os.read(master, 8192).decode("utf-8", errors="replace"))
        except OSError:
            pass
    content = (REPO / "hours.md").read_text()
    if "17:00" in content and "flat-tire" in content:
        edited = True
        break
    time.sleep(0.25)

timings["first_edit_ms"] = round((time.monotonic() - t_send) * 1000)
# Drain a couple more seconds for final reply text
end_drain = time.monotonic() + 3.0
while time.monotonic() < end_drain:
    r, _, _ = select.select([master], [], [], 0.2)
    if r:
        try:
            buf.append(os.read(master, 8192).decode("utf-8", errors="replace"))
        except OSError:
            pass

(OUT / "06-pty-after-task.txt").write_text(strip_ansi("".join(buf)))
log(f"First edit done={edited} in {timings['first_edit_ms']}ms")

# Detach/close PTY cleanly without killing the session in herdr-core (just SIGHUP the attach client)
os.close(master)
try:
    proc.terminate()
    proc.wait(timeout=5)
except Exception:
    pass

# If typing in PTY didn't trigger (e.g., Pi prompt wasn't ready yet), record that as a finding and fallback via vibest send so phone walk can still run
if not edited and session_id:
    log("PTY task did not land edit; recording and retrying via vibest send...")
    timings["pty_send_missed"] = True
    subprocess.run(["vibest", "send", session_id, "--", task_text], cwd=REPO, env=env, check=False)
    for _ in range(40):
        content = (REPO / "hours.md").read_text()
        if "17:00" in content and "flat-tire" in content:
            edited = True
            break
        time.sleep(0.5)

# 4. Run vibest ls, vibest doctor, git diff from a second shell
for name, cmd in [
    ("07-vibest-ls.txt", ["vibest", "ls"]),
    ("08-vibest-doctor.txt", ["vibest", "doctor"]),
    ("09-git-diff.txt", ["git", "diff"]),
]:
    res = subprocess.run(cmd, cwd=REPO, env=env, capture_output=True, text=True)
    (OUT / name).write_text(f"exit={res.returncode}\n{res.stdout}{res.stderr}")
    log(f"{' '.join(cmd)} exit={res.returncode}")

# 5. Run vibest environment invite (both piped and in a real PTY) and verify QR code decodes!
pipe_inv = subprocess.run(["vibest", "environment", "invite"], cwd=REPO, env=env, capture_output=True, text=True)
pipe_redacted = re.sub(r"vbi1_\S+", "vbi1_<REDACTED>", pipe_inv.stdout + pipe_inv.stderr)
(OUT / "10-invite-piped.txt").write_text(f"exit={pipe_inv.returncode}\n{pipe_redacted}")

t_inv = time.monotonic()
inv_pty = subprocess.run(
    ["script", "-qec", "stty cols 100 rows 40; vibest environment invite", "/dev/null"],
    cwd=REPO,
    env=env,
    capture_output=True,
    text=True,
    timeout=30,
)
timings["invite_ms"] = round((time.monotonic() - t_inv) * 1000)
raw_tty = strip_ansi(inv_pty.stdout)
lines = [ln for ln in raw_tty.split("\n") if ln.strip() != ""]
qr_lines = [ln for ln in lines if re.fullmatch(r"[ █▀▄]+", ln)]
link_line = next((ln.strip() for ln in lines if "vibest://connect?link=" in ln), "")
link_match = re.search(r"(vibest://connect\?link=\S+)", link_line)
phone_link = link_match.group(1) if link_match else ""

# Save secret link privately for walk-phone.mjs (deleted before artifact upload!)
(OUT / "invite-secret.txt").write_text(phone_link + "\n")

# Redact secrets before writing public artifact
def redact(s: str) -> str:
    s = re.sub(r"link=[^\s\"']+", "link=<REDACTED>", s)
    s = re.sub(r"vbi1_\S+", "vbi1_<REDACTED>", s)
    return s

(OUT / "11-invite-tty.txt").write_text(
    f"exit={inv_pty.returncode} elapsed={timings['invite_ms']}ms qr_lines={len(qr_lines)} has_link={bool(phone_link)}\n"
    + redact(raw_tty)
)
log(f"Invite TTY: qr_lines={len(qr_lines)} has_link={bool(phone_link)} in {timings['invite_ms']}ms")

# Render QR lines to PNG and decode with zbarimg
qr_decode_result = "no_qr_lines"
if qr_lines:
    rows = []
    for ln in qr_lines:
        top = [c in ("█", "▀") for c in ln]
        bot = [c in ("█", "▄") for c in ln]
        rows.append(top)
        rows.append(bot)
    w = max(len(r) for r in rows)
    h = len(rows)
    scale = 8
    pad = 4 * scale
    img = Image.new("L", (w * scale + 2 * pad, h * scale + 2 * pad), 255)
    px = img.load()
    for y, row in enumerate(rows):
        for x, dark in enumerate(row):
            if dark:
                for dy in range(scale):
                    for dx in range(scale):
                        px[pad + x * scale + dx, pad + y * scale + dy] = 0
    qr_png = OUT / "qr-rendered.png"
    img.save(qr_png)
    z = subprocess.run(["zbarimg", "--raw", "-q", str(qr_png)], capture_output=True, text=True)
    decoded = z.stdout.strip()
    qr_decode_result = f"exit={z.returncode} matches_printed_link={decoded == phone_link and bool(phone_link)} prefix={decoded[:30]}"
    log(f"QR decode: {qr_decode_result}")

(OUT / "12-qr-decode.txt").write_text(qr_decode_result + "\n")
timings["edited_after_first_task"] = edited
timings["session_id"] = session_id
timings["qr_lines"] = len(qr_lines)
timings["has_phone_link"] = bool(phone_link)
timings["qr_decode"] = qr_decode_result
(OUT / "linux-timings.json").write_text(json.dumps(timings, indent=2) + "\n")
log("Linux newcomer setup complete.")
