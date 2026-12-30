#!/usr/bin/env python3
"""Set up Nadia's computer before she leaves her desk (bakery + events, issues, team, open questions, 2 test photos, ANSI QR invite)."""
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

from PIL import Image, ImageDraw, ImageFont

HOME = Path.home()
ROOT = Path.cwd()
OUT = ROOT / "walk-out"
OUT.mkdir(parents=True, exist_ok=True)
PHOTOS = OUT / "photos"
PHOTOS.mkdir(parents=True, exist_ok=True)

BAKERY = HOME / "bakery"
EVENTS = HOME / "events"
REMOTES = HOME / "remotes"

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
    i = 0
    n = len(raw_line)
    while i < n:
        if raw_line[i] == "\x1b" and i + 1 < n and raw_line[i + 1] == "[":
            m = SGR.match(raw_line, i)
            if m:
                code_str = m.group(1)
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
            return None, None
    return top_row, bot_row

def make_photos():
    # 1. Wide chalkboard photo (1200x400) to check aspect ratio, thumbnail cropping & lightbox
    img1 = Image.new("RGB", (1200, 400), (28, 42, 34))
    d1 = ImageDraw.Draw(img1)
    d1.rectangle([16, 16, 1184, 384], outline=(228, 210, 170), width=8)
    try:
        font_lg = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 56)
        font_md = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 40)
    except Exception:
        font_lg = ImageFont.load_default()
        font_md = ImageFont.load_default()
    d1.text((54, 72), "SATURDAY CHALKBOARD", fill=(248, 240, 215), font=font_lg)
    d1.text((54, 176), "PICKUP AT GATE 4 BY 15:00", fill=(245, 198, 102), font=font_lg)
    d1.text((54, 286), "Cardamom buns  |  Almond croissants  |  Sourdough", fill=(212, 224, 210), font=font_md)
    img1.save(PHOTOS / "chalkboard-wide.png")

    # 2. Allergen card photo (640x760) for starting a second agent with a photo
    img2 = Image.new("RGB", (640, 760), (252, 246, 232))
    d2 = ImageDraw.Draw(img2)
    d2.rectangle([20, 20, 620, 740], outline=(185, 68, 42), width=10)
    d2.rectangle([20, 20, 620, 150], fill=(185, 68, 42))
    d2.text((64, 54), "ALLERGEN CARD", fill=(255, 255, 255), font=font_lg)
    d2.text((54, 210), "Almond Croissant", fill=(36, 28, 24), font=font_lg)
    d2.text((54, 310), "Contains: TREE NUTS", fill=(185, 68, 42), font=font_md)
    d2.text((54, 385), "Gluten, Milk, Eggs", fill=(60, 50, 45), font=font_md)
    d2.text((54, 500), "Saturday Tasting 11:00", fill=(45, 70, 55), font=font_md)
    img2.save(PHOTOS / "allergen-card.png")
    log("Generated chalkboard-wide.png and allergen-card.png")

make_photos()

# 1. Install Pi 1.10.0 and configure two local models
log("Installing Pi 1.10.0...")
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
                    "id": "local-fast",
                    "name": "Local Fast",
                    "contextWindow": 200000,
                    "maxTokens": 8000,
                    "reasoning": False,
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

# 2. Set up two git projects: bakery (with local bare origin remote) and events (local-only, no remote)
for p in (BAKERY, EVENTS, REMOTES):
    if p.exists():
        shutil.rmtree(p)
REMOTES.mkdir(parents=True)
subprocess.run(["git", "init", "--bare", str(REMOTES / "bakery.git")], check=True)

BAKERY.mkdir(parents=True)
subprocess.run(["git", "init", "-b", "main"], cwd=BAKERY, check=True)
subprocess.run(["git", "config", "user.name", "Nadia Park"], cwd=BAKERY, check=True)
subprocess.run(["git", "config", "user.email", "nadia@bakery.example"], cwd=BAKERY, check=True)
(BAKERY / "README.md").write_text("# Cornerstone Bakery\n\nWeekend menu and counter pickup rules.\n")
(BAKERY / "menu.md").write_text("# Saturday Pastry Menu\n\n- Cardamom buns\n- Sourdough loaves\n\n## Pickup\n\n- Counter pickup cutoff: 16:00\n")
(BAKERY / "cutoff.txt").write_text("16:00\n")
subprocess.run(["git", "add", "."], cwd=BAKERY, check=True)
subprocess.run(["git", "commit", "-m", "Initial bakery menu"], cwd=BAKERY, check=True)
subprocess.run(["git", "remote", "add", "origin", str(REMOTES / "bakery.git")], cwd=BAKERY, check=True)
subprocess.run(["git", "push", "-u", "origin", "main"], cwd=BAKERY, check=True)

EVENTS.mkdir(parents=True)
subprocess.run(["git", "init", "-b", "main"], cwd=EVENTS, check=True)
subprocess.run(["git", "config", "user.name", "Nadia Park"], cwd=EVENTS, check=True)
subprocess.run(["git", "config", "user.email", "nadia@bakery.example"], cwd=EVENTS, check=True)
(EVENTS / "README.md").write_text("# Bakery Weekend Events\n\nTasting schedule and sign-up notes.\n")
(EVENTS / "tasting.md").write_text("# Saturday Tasting Event\n\n- Hours: 11:00 to 14:00\n")
subprocess.run(["git", "add", "."], cwd=EVENTS, check=True)
subprocess.run(["git", "commit", "-m", "Initial tasting schedule"], cwd=EVENTS, check=True)

# 3. Start scripted local model
model_env = {**os.environ, "MODEL_LOG": str(OUT / "model.log"), "MODEL_PORT": "8931"}
subprocess.Popen(
    ["node", str(ROOT / "walk35" / "model.mjs")],
    env=model_env,
    stdout=open(OUT / "model-stdout.txt", "w"),
    stderr=subprocess.STDOUT,
    start_new_session=True,
)
time.sleep(1)

# 4. Install released v0.0.12 vibest
env_no_local = {k: v for k, v in os.environ.items() if k not in ("CI", "GITHUB_ACTIONS", "GITHUB_TOKEN")}
path_parts = [p for p in env_no_local.get("PATH", "").split(":") if p != str(HOME / ".local/bin")]
env_no_local["PATH"] = f"{pi_bin_dir}:" + ":".join(path_parts)
env_no_local["PI_SKIP_VERSION_CHECK"] = "1"
env_no_local["PI_OFFLINE"] = "1"
env_no_local["NO_PROXY"] = "127.0.0.1,localhost"
env_no_local["no_proxy"] = "127.0.0.1,localhost"
env_no_local["TERM"] = "xterm-256color"

inst = subprocess.run(
    ["sh", "-c", "curl -fsSL https://github.com/vibest-dev/vibest/releases/latest/download/install.sh | sh"],
    env=env_no_local,
    capture_output=True,
    text=True,
    timeout=120,
)
assert inst.returncode == 0, inst.stderr
env = dict(env_no_local)
env["PATH"] = f"{HOME / '.local/bin'}:{env_no_local['PATH']}"
for rc in (".bashrc", ".profile"):
    with open(HOME / rc, "a") as f:
        f.write(f'\nexport PATH="{HOME / ".local/bin"}:{pi_bin_dir}:$PATH"\n')
        f.write('export PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1 NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost\n')

ver = subprocess.run(["vibest", "--version"], env=env, capture_output=True, text=True)
(OUT / "01-version.txt").write_text(ver.stdout + ver.stderr)
log(f"Installed vibest: {ver.stdout.strip()}")

# 5. First run bare `vibest` in ~/bakery PTY so herdr-core is installed and vibestd is initialized
master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 32, 100, 0, 0))
proc = subprocess.Popen(
    ["vibest"],
    cwd=BAKERY,
    env=env,
    stdin=slave,
    stdout=slave,
    stderr=slave,
    close_fds=True,
    start_new_session=True,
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
                        return True
            except OSError:
                break
        if proc.poll() is not None:
            break
    return False

read_until(r"herdr-core|install|\[Y/n\]|\[y/N\]", 30.0)
os.write(master, b"\r")
read_until(r"coordinator|general|which agent", 45.0)
os.write(master, b"\r")

boot_id = None
t_open = time.monotonic()
for _ in range(100):
    r, _, _ = select.select([master], [], [], 0.25)
    if r:
        try:
            buf.append(os.read(master, 8192).decode("utf-8", errors="replace"))
        except OSError:
            pass
    ls_res = subprocess.run(["vibest", "ls"], cwd=BAKERY, env=env, capture_output=True, text=True)
    if ls_res.returncode == 0 and "ses_" in ls_res.stdout:
        try:
            parsed = json.loads(ls_res.stdout)
            if parsed.get("data"):
                boot_id = parsed["data"][0]["sessionId"]
                if "Local" in strip_ansi("".join(buf)) or (time.monotonic() - t_open) > 6:
                    break
        except Exception:
            pass
    time.sleep(0.25)

assert boot_id, f"Bootstrap session did not start: {strip_ansi(''.join(buf))[-400:]}"
log(f"Bootstrap session started (herdr-core ready): {boot_id}")

os.close(master)
try:
    proc.terminate()
    proc.wait(timeout=5)
except Exception:
    pass

# 6. Register second project (events), create issues in bakery, archive bootstrap, create Friday Prep (stopped) and Weekend Menu lead
def vcmd(args, cwd=BAKERY):
    r = subprocess.run(["vibest", *args], cwd=cwd, env=env, capture_output=True, text=True, timeout=60)
    log(f"vibest {' '.join(args)} -> exit={r.returncode}")
    if r.returncode != 0:
        log(f"  stderr: {r.stderr.strip()}")
    return r

vcmd(["archive", boot_id])
vcmd(["project", "add", str(EVENTS)], cwd=EVENTS)
vcmd(["issue", "create", "Confirm Saturday pickup cutoff and update chalkboard menu", "--status", "in_progress"])
vcmd(["issue", "create", "Check almond croissant allergen sign before noon", "--status", "todo"])
vcmd(["issue", "create", "Restock paper bags", "--status", "done"])

# Create one stopped agent ("Friday Prep") so Earlier list has history
fp = vcmd(["run", "--harness", "pi", "--title", "Friday Prep", "--", "Prepare Friday prep checklist for Saturday."])
fp_id = None
if fp.returncode == 0:
    try:
        fp_id = json.loads(fp.stdout)["sessionId"]
    except Exception:
        pass
if fp_id:
    time.sleep(6)
    vcmd(["stop", fp_id])
    log(f"Stopped Earlier agent Friday Prep: {fp_id}")

# Start Weekend Menu coordinator lead and let it spawn Menu (on I-1, opens cutoff form) and Pantry (opens oat milk form)
wm = vcmd([
    "run",
    "--harness",
    "pi",
    "--agent",
    "coordinator",
    "--title",
    "Weekend Menu",
    "--",
    "Lead Saturday bakery prep: have Menu update menu.md and confirm the pickup cutoff on I-1, and Pantry check the oat milk order.",
])
assert wm.returncode == 0, f"Weekend Menu failed: {wm.stdout} {wm.stderr}"
lead_id = json.loads(wm.stdout)["sessionId"]
Path("/tmp/bakery-lead").write_text(lead_id)
log(f"Lead Weekend Menu started: {lead_id}")

# Wait until both Attention items are open and Menu updated menu.md
att_ok = False
for _ in range(90):
    att = subprocess.run(["vibest", "attention", "ls"], cwd=BAKERY, env=env, capture_output=True, text=True)
    if att.returncode == 0 and "pickup cutoff" in att.stdout and "oat milk" in att.stdout:
        att_ok = True
        break
    time.sleep(0.5)
log(f"Both Attention items open: {att_ok}")
time.sleep(2)

# Save pre-departure snapshot from computer terminal
before_lines = []
for label, args, cwd in [
    ("bakery vibest ls --all", ["ls", "--all"], BAKERY),
    ("bakery vibest issue ls", ["issue", "ls"], BAKERY),
    ("bakery vibest attention ls", ["attention", "ls"], BAKERY),
    ("bakery git status -s", None, BAKERY),
]:
    before_lines.append(f"=== {label} ===")
    if args is not None:
        r = subprocess.run(["vibest", *args], cwd=cwd, env=env, capture_output=True, text=True)
        before_lines.append(r.stdout + r.stderr)
    else:
        r = subprocess.run(["git", "status", "-s"], cwd=cwd, env=env, capture_output=True, text=True)
        before_lines.append(r.stdout + r.stderr)
(OUT / "computer-before.txt").write_text("\n".join(before_lines))

# 7. Run vibest environment invite in a real 100x40 PTY and decode ANSI QR code
inv_pty = subprocess.run(
    ["script", "-qec", "stty cols 100 rows 40; vibest environment invite", "/dev/null"],
    cwd=BAKERY,
    env=env,
    capture_output=True,
    text=True,
    timeout=30,
)
raw_lines = inv_pty.stdout.replace("\r\n", "\n").replace("\r", "\n").split("\n")
plain_tty = strip_ansi(inv_pty.stdout)
(OUT / "02-invite-tty.txt").write_text(redact(plain_tty))

qr_grid = []
for raw_ln in raw_lines:
    stripped = strip_ansi(raw_ln)
    if stripped and re.fullmatch(r"[ █▀▄]+", stripped):
        top, bot = parse_ansi_qr_line(raw_ln)
        if top is not None and len(top) >= 20:
            qr_grid.append(top)
            qr_grid.append(bot)

assert qr_grid, "No QR grid parsed from vibest environment invite"
scale = 10
margin = 4
w = max(len(r) for r in qr_grid)
h = len(qr_grid)
qr_img = Image.new("RGB", ((w + 2 * margin) * scale, (h + 2 * margin) * scale), (255, 255, 255))
px = qr_img.load()
for y, row in enumerate(qr_grid):
    for x, dark in enumerate(row):
        if dark:
            for dy in range(scale):
                for dx in range(scale):
                    px[(x + margin) * scale + dx, (y + margin) * scale + dy] = (0, 0, 0)
qr_path = OUT / "qr-rendered.png"
qr_img.save(qr_path)

dec = subprocess.run(["zbarimg", "--raw", "-q", str(qr_path)], capture_output=True, text=True)
phone_link = dec.stdout.strip()
assert phone_link.startswith("vibest://connect?link="), f"QR decode failed: {dec.stderr}"
(OUT / "invite-secret.txt").write_text(phone_link + "\n")
log(f"Decoded QR link successfully ({len(phone_link)} chars).")
