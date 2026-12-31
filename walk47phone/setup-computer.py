#!/usr/bin/env python3
"""Set up Meadowbrook Seed Shop + docs + agents (open, helper worktree, stopped, archived) + iroh QR."""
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
REMOTE = HOME / "remote.git"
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


# 1. Configure Pi for local scripted model
pi_agent = HOME / ".pi" / "agent"
pi_agent.mkdir(parents=True, exist_ok=True)
(pi_agent / "models.json").write_text(json.dumps({
    "providers": {
        "local": {
            "baseUrl": "http://127.0.0.1:8931/v1",
            "apiKey": "local",
            "api": "openai-completions",
            "models": [
                {"id": "local", "name": "Local", "contextWindow": 200000, "maxTokens": 8000, "reasoning": False, "input": ["text", "image"]},
                {"id": "local-large", "name": "Local Large", "contextWindow": 200000, "maxTokens": 8000, "reasoning": False, "input": ["text", "image"]},
            ],
        }
    }
}))
(pi_agent / "settings.json").write_text(json.dumps({
    "defaultProvider": "local",
    "defaultModel": "local",
    "quietStartup": True,
}))

# 2. Seed identical Meadowbrook Seed Shop repo + docs repo
subprocess.run(["bash", str(ROOT / "walk47phone" / "seedshop.sh"), str(SHOP), str(REMOTE)], check=True)
if DOCS.exists():
    shutil.rmtree(DOCS)
DOCS.mkdir(parents=True)
subprocess.run(["git", "init", "-q", "-b", "main"], cwd=DOCS, check=True)
subprocess.run(["git", "config", "user.name", "Nadia"], cwd=DOCS, check=True)
subprocess.run(["git", "config", "user.email", "nadia@meadowbrook.example"], cwd=DOCS, check=True)
(DOCS / "care.md").write_text("# Nursery Care Sheets\n\nWater seedlings gently every morning.\n")
subprocess.run(["git", "add", "."], cwd=DOCS, check=True)
subprocess.run(["git", "commit", "-qm", "Initial care sheets"], cwd=DOCS, check=True)

# 3. Start scripted model
model_env = {**os.environ, "MODEL_LOG": str(OUT / "model.log"), "MODEL_PORT": "8931"}
subprocess.Popen(
    ["node", str(ROOT / "walk47phone" / "model.mjs")],
    env=model_env,
    stdout=open(OUT / "model-stdout.txt", "w"),
    stderr=subprocess.STDOUT,
    start_new_session=True,
)
time.sleep(1)

# 4. Prepare clean env and start hc + vibest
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


def vcmd(args, cwd=SHOP, check=True):
    r = subprocess.run(["vibest", *args], cwd=cwd, env=env, capture_output=True, text=True, timeout=90)
    log(f"vibest {' '.join(args)} -> exit={r.returncode}")
    if r.returncode != 0 and check:
        raise RuntimeError(f"vibest {args} failed ({r.returncode}):\n{r.stdout}\n{r.stderr}")
    return r


ver = vcmd(["--version"])
(OUT / "01-version.txt").write_text(ver.stdout + ver.stderr)
subprocess.run(["hc", "server", "start"], cwd=SHOP, env=env, check=True, timeout=30)

vcmd(["project", "add"], cwd=SHOP)
vcmd(["project", "add"], cwd=DOCS)


def launch(title, prompt, cwd=SHOP):
    r = vcmd(["api", "session.launch", "--harness", "pi", "--runtime", "hc", "--title", title, "--prompt", prompt], cwd=cwd)
    return re.search(r"ses_[0-9A-Za-z]{26}", r.stdout).group(0)


def wait_completed(sid, cwd=SHOP, min_exec=1, timeout=90):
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


lead_id = launch("Catalog Lead", "Prepare the spring catalog and start Price Checker.", SHOP)
seed_id = launch("Seed Counter", "Count winter seed packets.", SHOP)
old_id = launch("Old Order", "Log winter bulb order #104.", SHOP)
care_id = launch("Care Guide", "Update care sheet for spring.", DOCS)

wait_completed(lead_id, SHOP, 1)
wait_completed(seed_id, SHOP, 1)
wait_completed(old_id, SHOP, 1)
wait_completed(care_id, DOCS, 1)

checker_id = Path("/tmp/price-checker").read_text().strip()
wait_completed(checker_id, SHOP, 1)

# Stop Seed Counter (so it's stopped in Earlier) and archive Old Order (so we check archived visibility)
vcmd(["stop", seed_id], cwd=SHOP)
vcmd(["archive", old_id], cwd=SHOP)

Path("/tmp/r47-ids.json").write_text(json.dumps({
    "lead": lead_id,
    "checker": checker_id,
    "seed": seed_id,
    "old": old_id,
    "care": care_id,
}, indent=2))

with open(OUT / "03-setup-state.txt", "w") as f:
    for cmd in (["ls"], ["ls", "--stopped"], ["ls", "--archived"]):
        r = vcmd(cmd, cwd=SHOP, check=False)
        f.write(f"=== vibest {' '.join(cmd)} ===\n{r.stdout}{r.stderr}\n")

# Generate and decode ANSI QR from vibest environment invite
inv_pty = subprocess.run(
    ["script", "-qec", "stty cols 100 rows 40; vibest environment invite", "/dev/null"],
    cwd=SHOP, env=env, capture_output=True, text=True, timeout=30,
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

assert qr_grid, "No QR code found in vibest environment invite output"
w = max(len(r) for r in qr_grid)
h = len(qr_grid)
scale = 8
pad = 4 * scale
img = Image.new("RGB", (w * scale + 2 * pad, h * scale + 2 * pad), (255, 255, 255))
px = img.load()
for y, row in enumerate(qr_grid):
    for x, dark in enumerate(row):
        if dark:
            for dy in range(scale):
                for dx in range(scale):
                    px[pad + x * scale + dx, pad + y * scale + dy] = (0, 0, 0)
qr_png = OUT / "qr-rendered.png"
img.save(qr_png)
dec = subprocess.run(["zbarimg", "-q", "--raw", str(qr_png)], capture_output=True, text=True, check=True)
link = dec.stdout.strip()
assert link.startswith("vibest://connect?"), f"Unexpected QR link: {redact(link)}"
(OUT / "invite-secret.txt").write_text(link + "\n")
log("Decoded QR invite cleanly.")
