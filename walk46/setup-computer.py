#!/usr/bin/env python3
"""Set up vinyl record store team (Floor Lead -> Crate Picker + Sound Desk) on main vibest + decoded iroh QR."""
import json
import os
import re
import shutil
import subprocess
import time
from pathlib import Path

from PIL import Image

HOME = Path.home()
ROOT = Path.cwd()
OUT = ROOT / "walk-out"
OUT.mkdir(parents=True, exist_ok=True)
SHOP = HOME / "shop"
DOCS = HOME / "docs"

ANSI = re.compile(r"\x1b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])")
SGR = re.compile(r"\x1b\[([0-9;]*)m")


def strip_ansi(s: str) -> str:
    return ANSI.sub("", s).replace("\r\n", "\n").replace("\r", "\n")


def redact(s: str) -> str:
    s = re.sub(r"link=[^\s\"']+", "link=<REDACTED>", s)
    s = re.sub(r"vbi1_\S+", "vbi1_<REDACTED>", s)
    return s


def log(msg: str):
    print(f"[{time.strftime('%H:%M:%S', time.gmtime())}] {msg}", flush=True)


def parse_ansi_qr_line(raw_line: str):
    fg_dark, bg_dark, reverse = True, False, False
    top_row, bot_row = [], []
    i, n = 0, len(raw_line)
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


# 1. Configure Pi for local scripted model (two models + reasoning so Model & Effort sheet stays testable for F243)
pi_agent = HOME / ".pi" / "agent"
pi_agent.mkdir(parents=True, exist_ok=True)
(pi_agent / "models.json").write_text(json.dumps({
    "providers": {
        "local": {
            "baseUrl": "http://127.0.0.1:8931/v1",
            "apiKey": "local",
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

# 2. Create git projects: shop (vinyl record store) and docs (listening guide)
for p in (SHOP, DOCS):
    if p.exists():
        shutil.rmtree(p)
    p.mkdir(parents=True)
    subprocess.run(["git", "init", "-q", "-b", "main"], cwd=p, check=True)
    subprocess.run(["git", "config", "user.name", "RecordShop"], cwd=p, check=True)
    subprocess.run(["git", "config", "user.email", "shop@example.com"], cwd=p, check=True)

(SHOP / "README.md").write_text("# Wax & Needle Vinyl Shop\nNew Year crate-digging sale and listening night.\n")
(SHOP / "crates.txt").write_text("Featured pressings: TBD\n")
(SHOP / "listening.txt").write_text("Listening room layout: TBD\n")
subprocess.run(["git", "add", "."], cwd=SHOP, check=True)
subprocess.run(["git", "commit", "-qm", "Initial vinyl shop"], cwd=SHOP, check=True)

(DOCS / "README.md").write_text("# Listening Room Guide\nCare instructions for vintage mono pressings.\n")
subprocess.run(["git", "add", "."], cwd=DOCS, check=True)
subprocess.run(["git", "commit", "-qm", "Initial listening guide"], cwd=DOCS, check=True)

# 3. Start local scripted model
model_env = {**os.environ, "MODEL_LOG": str(OUT / "model.log"), "MODEL_PORT": "8931"}
subprocess.Popen(
    ["node", str(ROOT / "walk46" / "model.mjs")],
    env=model_env,
    stdout=open(OUT / "model-stdout.txt", "w"),
    stderr=subprocess.STDOUT,
    start_new_session=True,
)
time.sleep(1)

# 4. Prepare clean environment with main vibest + hc + pi on PATH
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


def vcmd(args, cwd=SHOP, extra_env=None, check=True):
    e = {**env, **(extra_env or {})}
    r = subprocess.run(["vibest", *args], cwd=cwd, env=e, capture_output=True, text=True, timeout=90)
    log(f"vibest {' '.join(args)} -> exit={r.returncode}")
    if r.returncode != 0 and check:
        raise RuntimeError(f"vibest {args} failed ({r.returncode}):\n{r.stdout}\n{r.stderr}")
    return r


ver = vcmd(["--version"])
(OUT / "01-version.txt").write_text(ver.stdout + ver.stderr)
log(f"Using vibest: {ver.stdout.strip()}")

# 4b. Start herdr-core (hc) daemon
hc_start = subprocess.run(["hc", "server", "start"], cwd=SHOP, env=env, capture_output=True, text=True, timeout=30)
log(f"hc server start -> exit={hc_start.returncode} {hc_start.stdout.strip()} {hc_start.stderr.strip()}")
assert hc_start.returncode == 0, f"hc server start failed: {hc_start.stdout}\n{hc_start.stderr}"

# 5. Register projects and start Floor Lead in shop
vcmd(["project", "add"], cwd=SHOP)
vcmd(["project", "add"], cwd=DOCS)

res = vcmd(
    [
        "api", "session.launch",
        "--harness", "pi",
        "--runtime", "hc",
        "--title", "Floor Lead",
        "--prompt", "Split the New Year vinyl sale prep between Crate Picker and Sound Desk.",
    ],
    cwd=SHOP,
)
lead_id = re.search(r"ses_[0-9A-Za-z]{26}", res.stdout).group(0)
Path("/tmp/shop-lead").write_text(lead_id + "\n")
log(f"Floor Lead launched: {lead_id}")


def wait_completed(sid, min_exec=1, timeout=90):
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        r = vcmd(["result", sid], cwd=SHOP, check=False)
        if r.returncode == 0:
            try:
                rep = json.loads(r.stdout).get("reply") or {}
                if (rep.get("executionId") or 0) >= min_exec and rep.get("outcome") == "completed":
                    return rep.get("executionId")
            except Exception:
                pass
        time.sleep(0.3)
    raise RuntimeError(f"Session {sid} did not complete exec >= {min_exec}")


wait_completed(lead_id, 1, timeout=90)
crate_id = Path("/tmp/shop-crate").read_text().strip()
sound_id = Path("/tmp/shop-sound").read_text().strip()
log(f"Delegation complete: Crate Picker={crate_id}, Sound Desk={sound_id}")

wait_completed(crate_id, 1, timeout=90)
wait_completed(sound_id, 1, timeout=90)

# Wait for both Attention items to be open
att_count = 0
for _ in range(40):
    att = vcmd(["attention", "ls"], cwd=SHOP, check=False)
    if att.returncode == 0 and "front crate" in att.stdout and "listening room" in att.stdout:
        att_count = 2
        break
    time.sleep(0.5)
log(f"Both Attention questions open: {att_count == 2}")
assert att_count == 2, f"Expected 2 Attention items, got:\n{att.stdout}"

# Stop Sound Desk while its Attention item is STILL OPEN (verify F218 stays repaired across restart)
vcmd(["stop", sound_id], cwd=SHOP)
log("Stopped Sound Desk with its Attention item still open.")

# Create an extra active automation for testing active-row Remove on phone (F235 #2098)
vcmd([
    "automation", "create", "Weekend flyer check",
    "Verify flyer print count.",
    "--at", "in 40 minutes",
    "--session", lead_id,
], cwd=SHOP)

# Save pre-emulator terminal snapshot
with open(OUT / "03-setup-state.txt", "w") as f:
    for cmd in (["ls", "--stopped"], ["issue", "ls"], ["attention", "ls"], ["automation", "ls"]):
        r = vcmd(cmd, cwd=SHOP, check=False)
        f.write(f"=== vibest {' '.join(cmd)} ===\n{r.stdout}{r.stderr}\n")

Path("/tmp/shop-setup-done-epoch").write_text(str(time.time()) + "\n")

# 6. Run vibest environment invite in a real 100x40 PTY and decode ANSI QR
inv_pty = subprocess.run(
    ["script", "-qec", "stty cols 100 rows 40; vibest environment invite", "/dev/null"],
    cwd=SHOP,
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

assert qr_grid, f"No QR grid parsed from vibest environment invite:\n{strip_ansi(inv_pty.stdout)}"
scale, margin = 10, 4
w, h = max(len(r) for r in qr_grid), len(qr_grid)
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
