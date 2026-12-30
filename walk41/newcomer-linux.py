#!/usr/bin/env python3
"""Round 41 Newcomer Linux setup: exact README curl (vibest.dev/install.sh -> v0.0.12), real PTY first start, first edit, doctor/config/ls, ANSI QR decode."""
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
REPO = HOME / "bookshop"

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
    fg_dark = True
    bg_dark = False
    reverse = False
    top_row = []
    bot_row = []
    sgr_seen = set()

    i = 0
    n = len(raw_line)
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


timings = {}

log("Installing Pi 1.10.0 as existing coding agent...")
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
                {
                    "id": "local",
                    "name": "Local",
                    "contextWindow": 200000,
                    "maxTokens": 8000,
                    "reasoning": True,
                    "input": ["text", "image"],
                },
                {
                    "id": "local-large",
                    "name": "Local Large",
                    "contextWindow": 200000,
                    "maxTokens": 8000,
                    "reasoning": True,
                    "input": ["text", "image"],
                },
            ],
        }
    }
}))
(pi_agent / "settings.json").write_text(json.dumps({
    "defaultProvider": "local",
    "defaultModel": "local",
    "quietStartup": True,
}))

if REPO.exists():
    shutil.rmtree(REPO)
(REPO / "docs").mkdir(parents=True)
subprocess.run(["git", "init", "-b", "main"], cwd=REPO, check=True)
subprocess.run(["git", "config", "user.name", "Noah Patel"], cwd=REPO, check=True)
subprocess.run(["git", "config", "user.email", "noah@bookshop.example"], cwd=REPO, check=True)
(REPO / "README.md").write_text("# Noah's Bookshop\n\nNeighborhood bookshop schedule, events, and checklists.\n")
(REPO / "hours.md").write_text(
    "# Noah's Bookshop\n\n## Opening Hours\n\n"
    "- Monday–Friday: 10:00–18:00\n"
    "- Saturday: 10:00–17:00\n"
    "- Sunday: 11:00–16:00\n"
)
(REPO / "inventory.md").write_text("# Featured Shelf\n\n- Autumn mysteries\n- Picture books for story hour\n")
(REPO / "docs" / "opening-checklist.md").write_text("# Opening Checklist\n\n1. Unlock front door\n2. Check hours.md sign\n3. Brew kettle\n")
subprocess.run(["git", "add", "."], cwd=REPO, check=True)
subprocess.run(["git", "commit", "-m", "Initial bookshop repository"], cwd=REPO, check=True)

model_env = {**os.environ, "PROJECT": str(REPO), "MODEL_LOG": str(OUT / "model.log"), "MODEL_PORT": "8931"}
subprocess.Popen(
    ["node", str(ROOT / "walk41" / "model.mjs")],
    env=model_env,
    stdout=open(OUT / "model-stdout.txt", "w"),
    stderr=subprocess.STDOUT,
    start_new_session=True,
)
time.sleep(1)

# 2. Exact README curl install (https://vibest.dev/install.sh)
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

# 3. Bare `vibest` in real 100x32 PTY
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
                    if rx.search(strip_ansi("".join(buf))):
                        return True, round((time.monotonic() - start) * 1000)
            except OSError:
                break
        if proc.poll() is not None:
            break
    return False, round((time.monotonic() - start) * 1000)


_, timings["prompt1_ms"] = read_until(r"herdr-core|install|\[Y/n\]|\[y/N\]", 30.0)
(OUT / "03-pty-prompt1.txt").write_text(strip_ansi("".join(buf)))
os.write(master, b"\r")

_, timings["prompt2_ms"] = read_until(r"coordinator|general|which agent", 60.0)
(OUT / "04-pty-prompt2.txt").write_text(strip_ansi("".join(buf)))
os.write(master, b"\r")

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
task_text = "Update Saturday hours in hours.md to 10:00–19:00 and add Sunday story hour (11:00–12:00)."
t_send = time.monotonic()
os.write(master, task_text.encode("utf-8"))
time.sleep(0.4)
os.write(master, b"\r")

edited = False
for _ in range(60):
    r, _, _ = select.select([master], [], [], 0.25)
    if r:
        try:
            buf.append(os.read(master, 8192).decode("utf-8", errors="replace"))
        except OSError:
            pass
    content = (REPO / "hours.md").read_text()
    if "19:00" in content and "story hour" in content:
        edited = True
        break
    time.sleep(0.25)

timings["first_edit_ms"] = round((time.monotonic() - t_send) * 1000)
end_drain = time.monotonic() + 2.5
while time.monotonic() < end_drain:
    r, _, _ = select.select([master], [], [], 0.2)
    if r:
        try:
            buf.append(os.read(master, 8192).decode("utf-8", errors="replace"))
        except OSError:
            pass

(OUT / "05-pty-full.txt").write_text(strip_ansi("".join(buf)))
os.close(master)
try:
    proc.terminate()
    proc.wait(timeout=5)
except Exception:
    pass

# Check newcomer commands from README / getting-started
for name, cmd in [
    ("06-doctor", ["vibest", "doctor"]),
    ("07-config", ["vibest", "config"]),
    ("08-ls", ["vibest", "ls"]),
]:
    r = subprocess.run(cmd, cwd=REPO, env=env, capture_output=True, text=True, timeout=30)
    (OUT / f"{name}.txt").write_text(f"exit={r.returncode}\n{r.stdout}{r.stderr}\n")

# 4. Run vibest environment invite in a real 100x40 PTY and decode ANSI QR code!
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
raw_lines = inv_pty.stdout.replace("\r\n", "\n").replace("\r", "\n").split("\n")
plain_tty = strip_ansi(inv_pty.stdout)
cmd_line = next((ln.strip() for ln in plain_tty.split("\n") if ln.strip().startswith("vibest environment add ")), "")
printed_link = next((ln.strip() for ln in plain_tty.split("\n") if "vibest://connect?link=" in ln), "")

qr_grid = []
all_sgr = set()
qr_raw_count = 0
for raw_ln in raw_lines:
    stripped = strip_ansi(raw_ln)
    if stripped and re.fullmatch(r"[ █▀▄]+", stripped):
        top, bot, sgr = parse_ansi_qr_line(raw_ln)
        all_sgr |= sgr
        if top is not None and len(top) >= 20:
            qr_raw_count += 1
            qr_grid.append(top)
            qr_grid.append(bot)

(OUT / "11-invite-tty.txt").write_text(
    f"exit={inv_pty.returncode} elapsed={timings['invite_ms']}ms qr_lines={qr_raw_count} sgr={sorted(all_sgr)} printed_link={bool(printed_link)}\n"
    + redact(plain_tty)
)
log(f"Invite TTY: qr_lines={qr_raw_count} sgr={sorted(all_sgr)} printed_link={bool(printed_link)}")

decoded_qr = ""
qr_decode_result = "no_qr_grid"
if qr_grid:
    for mode, inv_flag in [("ansi_normal", False), ("ansi_inverted", True)]:
        w = max(len(r) for r in qr_grid)
        h = len(qr_grid)
        scale = 8
        pad = 4 * scale
        img = Image.new("L", (w * scale + 2 * pad, h * scale + 2 * pad), 255)
        px = img.load()
        for y, row in enumerate(qr_grid):
            for x, dark in enumerate(row):
                is_black = (not dark) if inv_flag else dark
                if is_black:
                    for dy in range(scale):
                        for dx in range(scale):
                            px[pad + x * scale + dx, pad + y * scale + dy] = 0
        qr_png = OUT / "qr-rendered.png"
        img.save(qr_png)
        z = subprocess.run(["zbarimg", "--raw", "-q", str(qr_png)], capture_output=True, text=True)
        if z.returncode == 0 and z.stdout.strip():
            decoded_qr = z.stdout.strip()
            qr_decode_result = f"ok mode={mode} scheme={decoded_qr.split('?')[0] if '?' in decoded_qr else decoded_qr[:40]}"
            break
    else:
        qr_decode_result = f"failed_ansi sgr={sorted(all_sgr)} w={w} h={h}"
    log(f"QR decode: {qr_decode_result}")

(OUT / "12-qr-decode.txt").write_text(qr_decode_result + "\n")
(OUT / "invite-secret.txt").write_text((printed_link or decoded_qr) + "\n")
(OUT / "invite-cmd-secret.txt").write_text(cmd_line + "\n")

timings["edited_after_first_task"] = edited
timings["session_id"] = session_id
timings["qr_lines"] = qr_raw_count
timings["printed_plain_link"] = bool(printed_link)
timings["qr_decode"] = qr_decode_result
(OUT / "linux-timings.json").write_text(json.dumps(timings, indent=2) + "\n")
log("Linux newcomer setup complete.")
