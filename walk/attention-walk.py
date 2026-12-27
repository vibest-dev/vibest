import json, os, subprocess, time, traceback

from ui import ESC, HOME, OUT, ax, click, find_window, go, key, place, pt, row, see, sh, shot, start_app, typed, win

PHASE = os.environ["PHASE"]
TARGET = os.environ["TARGET"]
ROOT = os.environ.get("GITHUB_WORKSPACE", os.getcwd())
APP = f"{HOME}/.config/herdr-app"
SHOP = f"{HOME}/shop"
failed = []


def note(line):
    print(line, flush=True)
    with open(f"{OUT}/{PHASE}.log", "a") as log:
        log.write(line + "\n")


def shell(line, cwd=None, wait=60):
    note("   $ " + line)
    done = subprocess.run(["bash", "-c", line], cwd=cwd or HOME, capture_output=True, text=True, timeout=wait, stdin=subprocess.DEVNULL)
    said = (done.stdout + done.stderr).strip()
    if said:
        note("   " + said[:4000].replace("\n", "\n   "))
    if done.returncode:
        note(f"   [exit {done.returncode}]")
    return done.returncode, said


def words_of(picture):
    path = f"{OUT}/{picture}.png"
    if not os.path.exists(path):
        return ""
    said = sh("tesseract", path, "stdout")
    note("   ocr " + picture + " | " + " ".join(said.split())[:500])
    return said


def install_layout():
    dist = f"{ROOT}/apps/vibest-herdr-app-layout/dist"
    for part in ("layouts", "themes"):
        sh("rm", "-rf", f"{APP}/{part}")
        sh("cp", "-R", f"{dist}/{part}", f"{APP}/")
    os.makedirs(f"{APP}/mods", exist_ok=True)
    for name in os.listdir(f"{dist}/mods"):
        sh("rm", "-rf", f"{APP}/mods/{name}")
        sh("cp", "-R", f"{dist}/mods/{name}", f"{APP}/mods/{name}")
    keys = json.load(open(f"{dist}/keys.json"))
    path = f"{APP}/keys.json"
    known = json.load(open(path)) if os.path.exists(path) else {}
    known["layout:vibest"] = keys["layout:vibest"]
    json.dump(known, open(path, "w"), indent=2)
    sh("herdr-app", "do", "layout.switch", "--name", "vibest")
    time.sleep(3)


def paste():
    return sh("xclip", "-selection", "clipboard", "-o")


def ocr_words(picture):
    path = f"{OUT}/{picture}.png"
    if not os.path.exists(path):
        return []
    said = sh("tesseract", path, "stdout", "tsv")
    rows = []
    for line in said.splitlines()[1:]:
        parts = line.split("\t")
        if len(parts) < 12:
            continue
        text = parts[11].strip()
        if text:
            rows.append({"text": text, "x": int(parts[6]), "y": int(parts[7]), "w": int(parts[8]), "h": int(parts[9])})
    return rows


def ocr_at(picture, needle, start=False):
    words = ocr_words(picture)
    want = needle.lower().split()[0]
    for word in words:
        text = word["text"].lower()
        if (text.startswith(want) if start else text == want):
            return {
                "name": needle,
                "x": win["x"] + word["x"],
                "y": win["y"] + word["y"],
                "w": max(24, word["w"]),
                "h": max(18, word["h"]),
                "role": "button",
                "on": False,
            }
    return None


def click_seen(name, picture, start=False, wait=4):
    try:
        click(see(name, start=start, wait=wait))
        return True
    except LookupError:
        hit = ocr_at(picture, name, start=start)
        if hit:
            click(hit)
            return True
        return False


def copy_keys():
    pt("key", "ctrl+a")
    time.sleep(0.3)
    pt("key", "ctrl+c")
    time.sleep(0.3)
    return paste()


PLAN = """<a2ui>
surface("main")
root = Column([
  Text("Please read this plan before the change."),
  Text("```sh\\necho hello-from-plan\\n```"),
  Text("The last paragraph stays after the block."),
  Text("Copy code"),
  Button(Text("Go on"), "primary", action=Event("reply", userMessage="Go on with the plan."))
])
</a2ui>
"""

QUESTION = """<a2ui>
surface("main")
root = Column([
  Text("Use this config?"),
  Text("```yaml\\nserver:\\n  port: 8080\\n```"),
  Button(Text("Yes"), "primary", action=Event("reply", userMessage="Yes, use this config.")),
  Button(Text("No"), action=Event("reply", userMessage="No, do not use this config."))
])
</a2ui>
"""

PLAIN = """<a2ui>
surface("main")
root = Column([
  Text("Fix *_a_* in <b> #1.  Go on?", variant="body"),
  Text("A caption under the summary", variant="caption"),
  TextField("A field label", "", placeholder="Type here"),
  Text("A fact: the shop opens at six", variant="caption"),
  Button(Text("Keep going"), action=Event("reply", userMessage="Keep going."))
])
</a2ui>
"""


asker = {"id": None}


def write_ui(name, ui):
    path = f"/tmp/walk/{name}.a2ui"
    with open(path, "w") as out:
        out.write(ui)
    return path


def start_model():
    log = open(f"{OUT}/model.log", "a")
    env = os.environ.copy()
    env["MODEL_LOG"] = f"{OUT}/model.log"
    subprocess.Popen(["node", f"{os.environ['WALK']}/model.mjs"], stdout=log, stderr=log, env=env, start_new_session=True)
    time.sleep(0.5)


def prepare_pi():
    folder = f"{HOME}/.pi/agent"
    os.makedirs(folder, exist_ok=True)
    with open(f"{folder}/settings.json", "w") as out:
        json.dump({"defaultProvider": "local", "defaultModel": "local", "quietStartup": True}, out)
    with open(f"{folder}/models.json", "w") as out:
        json.dump(
            {
                "providers": {
                    "local": {
                        "baseUrl": "http://127.0.0.1:8931/v1",
                        "apiKey": "none",
                        "api": "openai-completions",
                        "models": [{"id": "local", "contextWindow": 200000, "maxTokens": 8000}],
                    }
                }
            },
            out,
        )
    with open(f"{folder}/trust.json", "w") as out:
        json.dump({os.path.realpath(SHOP): True}, out)
    os.environ["PI_CODING_AGENT_DIR"] = folder
    os.environ["PI_SKIP_VERSION_CHECK"] = "1"
    os.environ["PI_OFFLINE"] = "1"


def wait_asker():
    end = time.time() + 20
    while time.time() < end:
        code, said = shell("vibest ls --full", cwd=SHOP, wait=10)
        sid = None
        try:
            parsed = json.loads(said)
            rows = parsed.get("data") if isinstance(parsed, dict) else parsed
            for item in rows if isinstance(rows, list) else []:
                if isinstance(item, dict) and item.get("sessionId"):
                    sid = item["sessionId"]
                    break
        except json.JSONDecodeError:
            found = [part for part in said.replace('"', " ").split() if part.startswith("ses_")]
            sid = found[0] if found else None
        if sid:
            asker["id"] = sid
            note("   asker " + sid)
            return sid
        time.sleep(1)
    failed.append("start asker")
    note("   asker missing")
    return None


def named_now(name, start=False, wait=8):
    spots = ((150, 80), (150, 140), (220, 180), (320, 240), (420, 280), (500, 360), (500, 480), (640, 420), (742, 482))
    end = time.time() + wait
    while True:
        for x, y in spots:
            go(win["x"] + x, win["y"] + y, 60, 220)
            for r in ax():
                fits = r["name"].startswith(name) if start else r["name"] == name
                if fits and r["w"] > 0:
                    return r
        if time.time() > end:
            return None
        time.sleep(0.3)


def start_asker():
    shop = row("Project shop")
    go(shop["x"] + shop["w"] / 2, shop["y"] + shop["h"] / 2)
    time.sleep(0.4)
    click(shop, dx=max(8, shop["w"] - 12))
    time.sleep(0.8)
    shot(f"{PHASE}-start-menu", keep=True)
    task = named_now("Start with a task", start=True, wait=4)
    if task:
        click(task)
        time.sleep(1)
    shot(f"{PHASE}-start", keep=True)
    harness = named_now("Choose harness", start=True, wait=4)
    if harness and "Pi" not in harness["name"]:
        click(harness)
        time.sleep(0.4)
        pick = named_now("Select Pi", start=True, wait=4) or named_now("Pi", wait=4)
        if pick:
            click(pick)
            time.sleep(0.4)
        else:
            failed.append("choose Pi")
    field = named_now("What should the agent do?", start=True, wait=4)
    send = named_now("Send", wait=4)
    if field:
        click(field)
    elif send:
        go(send["x"] - 180, send["y"] - 40, 80, 200)
        pt("path", "down", "up")
        time.sleep(0.4)
    else:
        failed.append("start field")
    typed("Open the plan.")
    send = named_now("Send", wait=4) or send
    if send:
        click(send)
    else:
        failed.append("send")
    time.sleep(1)
    shot(f"{PHASE}-started", keep=True)
    return wait_asker()


def wait_item(summary, wait=20):
    end = time.time() + wait
    said = ""
    while time.time() < end:
        code, said = shell("vibest attention ls", cwd=SHOP, wait=10)
        if summary in said:
            if '"sessionId":null' in said.replace(" ", ""):
                failed.append("item has no session")
            return said
        time.sleep(0.5)
    failed.append("missing " + summary[:24])
    return said


def ask(line):
    if not asker["id"]:
        failed.append("no asker")
        return
    shell(f"vibest send {asker['id']} -- {json.dumps(line)}", cwd=SHOP)


def walk():
    note(f"-- setup {PHASE} {TARGET}")
    os.makedirs(SHOP, exist_ok=True)
    shell("git init -q -b main && echo '# shop' > README.md && git add README.md && git -c user.name=Sam -c user.email=sam@fernway.example commit -q -m Start", cwd=SHOP)
    write_ui("plan", PLAN)
    write_ui("question", QUESTION)
    write_ui("plain", PLAIN)
    prepare_pi()
    start_model()
    shell("vibest server start")
    shell("vibest project add", cwd=SHOP)
    start_app()
    place()
    wide, high = map(int, pt("screen").split())
    pt("place", win["id"], min(1560, wide), min(860, high - 40))
    time.sleep(2)
    find_window()
    install_layout()
    key(ESC)
    time.sleep(0.6)
    shot(f"{PHASE}-00-open", keep=True)
    click(row("Project shop"), dx=60)
    time.sleep(1)
    start_asker()
    wait_item("Plan with a shell block")
    click(row("Attention"), dx=40)
    time.sleep(1)
    shot(f"{PHASE}-01-attention", keep=True)

    wait_item("Plan with a shell block")
    time.sleep(1)
    click(row("Attention"), dx=40)
    time.sleep(1)
    shot(f"{PHASE}-02-plan", keep=True)
    plan = words_of(f"{PHASE}-02-plan")
    if "hello-from-plan" not in plan and "Please read this plan" not in plan:
        failed.append("plan text")
    if click_seen("Please read this plan", f"{PHASE}-02-plan", start=True):
        copied = copy_keys()
        note("   plan copy " + copied[:300].replace("\n", " | "))
        with open(f"{OUT}/plan-copy.txt", "w") as out:
            out.write(copied)
        if "Please read this plan" not in copied or "hello-from-plan" not in copied or "last paragraph" not in copied:
            failed.append("plan copy")
    else:
        failed.append("plan click")

    if click_seen("Copy code", f"{PHASE}-02-plan", start=True):
        time.sleep(0.4)
        shot(f"{PHASE}-03-copied", keep=True)
        copied = paste()
        note("   code copy " + copied[:200].replace("\n", " | "))
        with open(f"{OUT}/code-copy.txt", "w") as out:
            out.write(copied)
        shown = words_of(f"{PHASE}-03-copied")
        if "Copied" not in shown and "copied" not in shown.lower():
            failed.append("copied label")
        if "echo hello-from-plan" not in copied or "```" in copied:
            failed.append("code copy")
    else:
        failed.append("copy code")

    ask("Open the question.")
    wait_item("Use this config?")
    time.sleep(1)
    click(row("Attention"), dx=40)
    time.sleep(1)
    shot(f"{PHASE}-04-question-list", keep=True)
    if not click_seen("Use this config?", f"{PHASE}-04-question-list", start=True):
        failed.append("open question")
    time.sleep(0.8)
    shot(f"{PHASE}-04-question", keep=True)
    question = words_of(f"{PHASE}-04-question")
    if "port" not in question or "8080" not in question:
        failed.append("question code")

    ask("Open the plain item.")
    wait_item("Fix *_a_* in <b> #1.  Go on?")
    time.sleep(1)
    click(row("Attention"), dx=40)
    time.sleep(1)
    shot(f"{PHASE}-05-plain-list", keep=True)
    if not click_seen("Fix", f"{PHASE}-05-plain-list", start=True):
        failed.append("open plain")
    time.sleep(0.8)
    shot(f"{PHASE}-05-plain", keep=True)
    plain = words_of(f"{PHASE}-05-plain")
    if "Fix" not in plain or "Go on" not in plain:
        failed.append("plain summary")
    if "*_a_*" in plain or "<b>" in plain:
        note("   summary kept markup marks")

    if click_seen("Keep going", f"{PHASE}-05-plain", start=True):
        time.sleep(0.6)
        shot(f"{PHASE}-06-option", keep=True)
    else:
        failed.append("option click")

    pt("place", win["id"], 900, 860)
    time.sleep(1)
    find_window()
    shot(f"{PHASE}-07-narrow", keep=True)

    status = sh("herdr-app", "status")
    note("   status " + status[:500])
    with open(f"{OUT}/status.txt", "w") as out:
        out.write(status + "\n")
    if "error" in status.lower() and "mod" in status.lower():
        failed.append("mod error")


try:
    walk()
except Exception as error:
    note("FAILED " + type(error).__name__ + " " + str(error)[:1800])
    note(traceback.format_exc())
    try:
        shot(f"{PHASE}-error", keep=True)
    except Exception:
        pass
    failed.append(str(error)[:200])

note("failed: " + ("; ".join(failed) if failed else "none"))
with open(f"{OUT}/{PHASE}-failed.txt", "w") as out:
    out.write("\n".join(failed) + "\n")
if failed:
    raise SystemExit(1)
