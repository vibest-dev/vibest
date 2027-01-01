#!/usr/bin/env python3
"""Set up Mateo's computer before he leaves his desk (workshop + rides, issues, team, open questions, 3 test PNGs, ANSI QR invite)."""
import json
import os
import re
import shutil
import subprocess
import time
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HOME = Path.home()
ROOT = Path.cwd()
OUT = ROOT / "walk-out"
OUT.mkdir(parents=True, exist_ok=True)
PHOTOS = OUT / "photos"
PHOTOS.mkdir(parents=True, exist_ok=True)

WORKSHOP = HOME / "workshop"
RIDES = HOME / "rides"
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
    try:
        font_lg = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 52)
        font_md = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 36)
    except Exception:
        font_lg = ImageFont.load_default()
        font_md = ImageFont.load_default()

    # 1. Wide bench board photo (1200x400) with crisp border to detect any edge cropping
    img1 = Image.new("RGB", (1200, 400), (24, 38, 46))
    d1 = ImageDraw.Draw(img1)
    d1.rectangle([16, 16, 1184, 384], outline=(240, 198, 102), width=8)
    d1.text((52, 68), "SATURDAY BENCH BOARD", fill=(248, 244, 232), font=font_lg)
    d1.text((52, 174), "GATE 2 CUTOFF AT 14:00", fill=(245, 198, 102), font=font_lg)
    d1.text((52, 286), "Bays 1-2 Bleed  |  Bays 3-4 Pads  |  Youth Check", fill=(205, 224, 230), font=font_md)
    img1.save(PHOTOS / "bench-board-wide.png")

    # 2. Portrait route card (640x760) with bright coral frame on all 4 sides to verify F215 uncropped portrait bubbles
    img2 = Image.new("RGB", (640, 760), (250, 247, 240))
    d2 = ImageDraw.Draw(img2)
    d2.rectangle([18, 18, 622, 742], outline=(214, 72, 54), width=10)
    d2.text((50, 64), "SUNDAY GRAVEL", fill=(32, 32, 36), font=font_lg)
    d2.text((50, 148), "NORTH BRIDGE", fill=(214, 72, 54), font=font_lg)
    d2.text((50, 260), "Rollout: 07:30 sharp", fill=(45, 45, 50), font=font_md)
    d2.text((50, 340), "Distance: 58 km loop", fill=(45, 45, 50), font=font_md)
    d2.text((50, 420), "Ridge climb at km 24", fill=(45, 45, 50), font=font_md)
    d2.text((50, 520), "Bring 40mm spare tube", fill=(45, 45, 50), font=font_md)
    d2.text((50, 640), "BOTTOM EDGE OK", fill=(214, 72, 54), font=font_lg)
    img2.save(PHOTOS / "route-card-tall.png")

    # 3. Diagram PNG written by agent into repo to verify Android Changes image diff (F233 / #2091)
    img3 = Image.new("RGB", (640, 360), (238, 245, 240))
    d3 = ImageDraw.Draw(img3)
    d3.rectangle([12, 12, 628, 348], outline=(42, 118, 86), width=8)
    d3.text((48, 72), "BAY MAP: GATE 2", fill=(24, 62, 46), font=font_lg)
    d3.text((48, 178), "Stands 1-4 | Tool Wall", fill=(42, 118, 86), font=font_md)
    img3.save("/tmp/rack-map.png")


make_photos()

# 1. Configure Pi two local models (Local with reasoning/effort, Local Fast without)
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
}, indent=2))
(pi_agent / "settings.json").write_text(json.dumps({
    "defaultProvider": "local",
    "defaultModel": "local",
    "quietStartup": True,
}))

# 2. Seed workshop (with local bare origin remote) & rides (local-only, no remote)
for d in (WORKSHOP, RIDES, REMOTES):
    if d.exists():
        shutil.rmtree(d)
    d.mkdir(parents=True)

bare = REMOTES / "workshop.git"
subprocess.run(["git", "init", "-q", "--bare", str(bare)], check=True)

subprocess.run(["git", "init", "-q", "-b", "main"], cwd=WORKSHOP, check=True)
subprocess.run(["git", "config", "user.name", "Mateo"], cwd=WORKSHOP, check=True)
subprocess.run(["git", "config", "user.email", "mateo@workshop.example"], cwd=WORKSHOP, check=True)
(WORKSHOP / "README.md").write_text("# Mateo's Bike Workshop\n\nWeekend brake clinics, repairs, and parts.\n")
(WORKSHOP / "clinic.md").write_text("# Saturday Brake Clinic\n\n- Hours: 09:00 to 16:00\n")
subprocess.run(["git", "add", "."], cwd=WORKSHOP, check=True)
subprocess.run(["git", "commit", "-qm", "Initial workshop"], cwd=WORKSHOP, check=True)
subprocess.run(["git", "remote", "add", "origin", str(bare)], cwd=WORKSHOP, check=True)
subprocess.run(["git", "push", "-q", "-u", "origin", "main"], cwd=WORKSHOP, check=True)

subprocess.run(["git", "init", "-q", "-b", "main"], cwd=RIDES, check=True)
subprocess.run(["git", "config", "user.name", "Mateo"], cwd=RIDES, check=True)
subprocess.run(["git", "config", "user.email", "mateo@workshop.example"], cwd=RIDES, check=True)
(RIDES / "README.md").write_text("# Sunday Gravel Rides\n\nLocal group route notes (no remote).\n")
subprocess.run(["git", "add", "."], cwd=RIDES, check=True)
subprocess.run(["git", "commit", "-qm", "Initial rides"], cwd=RIDES, check=True)

# 3. Start scripted model
model_env = {**os.environ, "MODEL_LOG": str(OUT / "model.log"), "MODEL_PORT": "8931"}
subprocess.Popen(
    ["node", str(ROOT / "walk51" / "model.mjs")],
    env=model_env,
    stdout=open(OUT / "model-stdout.txt", "w"),
    stderr=subprocess.STDOUT,
    start_new_session=True,
)
time.sleep(1)

# 4. Prepare clean env using built main vibest CLI
env = {k: v for k, v in os.environ.items() if k not in ("CI", "GITHUB_ACTIONS", "GITHUB_TOKEN")}
env["PATH"] = f"{ROOT / 'packages/cli/dist'}:{HOME / '.local/bin'}:{env.get('PATH', '')}"
env["PI_SKIP_VERSION_CHECK"] = "1"
env["PI_OFFLINE"] = "1"
env["NO_PROXY"] = "127.0.0.1,localhost"
env["no_proxy"] = "127.0.0.1,localhost"
env["TERM"] = "xterm-256color"

for rc in (".bashrc", ".profile", ".zshenv"):
    with open(HOME / rc, "a") as f:
        f.write(f'\nexport PATH="{ROOT / "packages/cli/dist"}:{HOME / ".local/bin"}:$PATH"\n')
        f.write('export PI_SKIP_VERSION_CHECK=1 PI_OFFLINE=1 NO_PROXY=127.0.0.1,localhost no_proxy=127.0.0.1,localhost\n')


def vcmd(args, cwd=WORKSHOP, check=True):
    r = subprocess.run(["vibest", *args], cwd=cwd, env=env, capture_output=True, text=True, timeout=90)
    log(f"vibest {' '.join(args)} -> exit={r.returncode}")
    if r.returncode != 0 and check:
        raise RuntimeError(f"vibest {args} failed ({r.returncode}):\n{r.stdout}\n{r.stderr}")
    return r


ver = vcmd(["--version"])
(OUT / "01-version.txt").write_text(ver.stdout + ver.stderr)
subprocess.run(["hc", "server", "start"], cwd=WORKSHOP, env=env, check=True, timeout=30)

vcmd(["project", "add"], cwd=WORKSHOP)
vcmd(["project", "add"], cwd=RIDES)

# Issues in workshop
vcmd(["issue", "create", "Post Saturday brake clinic cutoff", "--status", "in_progress"], cwd=WORKSHOP)
vcmd(["issue", "create", "Write tubeless sealant guide"], cwd=WORKSHOP)
vcmd(["issue", "create", "Order brass spoke nipples", "--status", "done"], cwd=WORKSHOP)

# One unasked Attention item in workshop to verify #2160 unasked header title ("Attention")
vcmd(["attention", "open", "Check spare floor pump gauge before Saturday"], cwd=WORKSHOP)


def launch(title, prompt, cwd=WORKSHOP, agent="coordinator"):
    r = vcmd(["api", "session.launch", "--harness", "pi", "--runtime", "hc", "--agent", agent, "--title", title, "--prompt", prompt], cwd=cwd)
    return re.search(r"ses_[0-9A-Za-z]{26}", r.stdout).group(0)


def wait_completed(sid, cwd=WORKSHOP, min_exec=1, timeout=90):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        r = vcmd(["result", sid], cwd=cwd, check=False)
        if r.returncode == 0:
            try:
                rep = json.loads(r.stdout).get("reply") or {}
                if (rep.get("executionId") or 0) >= min_exec and rep.get("outcome") == "completed":
                    return rep.get("executionId")
            except Exception:
                pass
        time.sleep(0.3)
    raise RuntimeError(f"Session {sid} did not complete exec >= {min_exec}")


lead_id = launch("Weekend Bench", "Lead Saturday workshop prep.", WORKSHOP)
Path("/tmp/workshop-lead").write_text(lead_id + "\n")
wait_completed(lead_id, WORKSHOP, 1)

# Also launch a root session (Tire Check) and stop it unread to verify #2158 (Home Finished) & #2160 (Projects count + project Finished section)
tire_id = launch("Tire Check", "Check spare gravel tires in stock.", WORKSHOP, agent="general")
wait_completed(tire_id, WORKSHOP, 1)
vcmd(["stop", tire_id], cwd=WORKSHOP)

# Wait for all three spawned helpers (Rack Audit, Front Desk, Parts) to finish turn 1
end = time.monotonic() + 90
ids = {}
while time.monotonic() < end:
    ls_out = json.loads(vcmd(["ls"], cwd=WORKSHOP).stdout)
    sessions = ls_out if isinstance(ls_out, list) else ls_out.get("sessions") or ls_out.get("data") or []
    for s in sessions:
        t = s.get("title") or ""
        sid = s.get("sessionId") or s.get("id")
        if t in ("Rack Audit", "Front Desk", "Parts") and sid:
            ids[t] = sid
    if len(ids) == 3:
        break
    time.sleep(0.5)
assert len(ids) == 3, f"Expected 3 helpers, found {ids}"

for name, sid in ids.items():
    wait_completed(sid, WORKSHOP, 1)
    log(f"Helper {name} ({sid}) completed turn 1")

# Stop Rack Audit so it is a stopped, unread Finished agent (verifying #2158 Home + #2160 project count & section!)
vcmd(["stop", ids["Rack Audit"]], cwd=WORKSHOP)

# Save session IDs for walks
(OUT / "sessions.json").write_text(json.dumps({"lead": lead_id, **ids}, indent=2))

with open(OUT / "03-setup-state.txt", "w") as f:
    for cmd in (["ls"], ["ls", "--stopped"], ["attention", "ls"], ["issue", "ls"]):
        r = vcmd(cmd, cwd=WORKSHOP, check=False)
        f.write(f"=== vibest {' '.join(cmd)} ===\n{r.stdout}{r.stderr}\n")

# Generate and decode ANSI QR from vibest environment invite
inv_pty = subprocess.run(
    ["script", "-qec", "stty cols 100 rows 40; vibest environment invite", "/dev/null"],
    cwd=WORKSHOP,
    env=env,
    capture_output=True,
    text=True,
    timeout=30,
)
raw_lines = inv_pty.stdout.replace("\r\n", "\n").replace("\r", "\n").split("\n")
(OUT / "02-invite-tty.txt").write_text(redact(strip_ansi(inv_pty.stdout)))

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
