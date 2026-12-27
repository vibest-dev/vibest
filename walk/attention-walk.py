import json, os, pty, subprocess, threading, time, traceback
from http.server import BaseHTTPRequestHandler, HTTPServer

from ui import HOME, OUT, click, find_window, place, pt, row, see, sh, shot, start_app, win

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


def start_model():
    class Reply(BaseHTTPRequestHandler):
        def do_GET(self):
            body = b'{"data":[{"id":"m","object":"model"}]}'
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            length = int(self.headers.get("Content-Length", "0"))
            self.rfile.read(length)
            body = (
                'data: {"id":"x","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{"role":"assistant","content":"ok"},"finish_reason":null}]}\n\n'
                'data: {"id":"x","object":"chat.completion.chunk","created":1,"model":"m","choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":1,"total_tokens":2}}\n\n'
                "data: [DONE]\n\n"
            ).encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_args):
            return

    server = HTTPServer(("127.0.0.1", 0), Reply)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return f"http://127.0.0.1:{server.server_port}/v1"


def start_asker():
    url = start_model()
    folder = "/tmp/walk/pi"
    os.makedirs(folder, exist_ok=True)
    with open(f"{folder}/settings.json", "w") as out:
        json.dump({"defaultProvider": "fake", "defaultModel": "m"}, out)
    with open(f"{folder}/models.json", "w") as out:
        json.dump(
            {
                "providers": {
                    "fake": {
                        "baseUrl": url,
                        "apiKey": "fake",
                        "api": "openai-completions",
                        "models": [{"id": "m", "contextWindow": 100000, "maxTokens": 1000}],
                    }
                }
            },
            out,
        )
    with open(f"{folder}/trust.json", "w") as out:
        json.dump({os.path.realpath(SHOP): True}, out)
    env = os.environ.copy()
    env["PI_CODING_AGENT_DIR"] = folder
    pid, _fd = pty.fork()
    if pid == 0:
        os.chdir(SHOP)
        os.execvpe("vibest", ["vibest", "--harness", "pi", "Wait for the walk."], env)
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


def open_item(summary, ui):
    path = f"/tmp/walk/{summary[:12].replace(' ', '-')}.a2ui"
    with open(path, "w") as out:
        out.write(ui)
    prefix = f"VIBEST_SESSION_ID={asker['id']} " if asker["id"] else ""
    code, said = shell(f"{prefix}vibest attention open {json.dumps(summary)} --ui {path}", cwd=SHOP)
    if code:
        failed.append("open " + summary[:24])
    if '"sessionId":null' in said.replace(" ", ""):
        failed.append("item has no session")
    return said


def walk():
    note(f"-- setup {PHASE} {TARGET}")
    os.makedirs(SHOP, exist_ok=True)
    shell("git init -q -b main && echo '# shop' > README.md && git add README.md && git -c user.name=Sam -c user.email=sam@fernway.example commit -q -m Start", cwd=SHOP)
    shell("vibest server start")
    shell("vibest project add", cwd=SHOP)
    start_asker()
    start_app()
    place()
    wide, high = map(int, pt("screen").split())
    pt("place", win["id"], min(1560, wide), min(860, high - 40))
    time.sleep(2)
    find_window()
    install_layout()
    shot(f"{PHASE}-00-open", keep=True)
    click(row("Project shop"), dx=60)
    time.sleep(1)
    click(row("Attention"), dx=40)
    time.sleep(1)
    shot(f"{PHASE}-01-attention", keep=True)

    open_item("Plan with a shell block", PLAN)
    time.sleep(1)
    click(row("Attention"), dx=40)
    time.sleep(1)
    shot(f"{PHASE}-02-plan", keep=True)
    plan = words_of(f"{PHASE}-02-plan")
    if "hello-from-plan" not in plan and "Please read this plan" not in plan:
        failed.append("plan text")
    try:
        intro = see("Please read this plan", start=True, wait=4)
        click(intro)
        copied = copy_keys()
        note("   plan copy " + copied[:300].replace("\n", " | "))
        with open(f"{OUT}/plan-copy.txt", "w") as out:
            out.write(copied)
        if "Please read this plan" not in copied or "hello-from-plan" not in copied or "last paragraph" not in copied:
            failed.append("plan copy")
    except LookupError:
        failed.append("plan click")

    try:
        click(see("Copy code", start=True, wait=4))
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
    except LookupError:
        failed.append("copy code")

    open_item("Use this config?", QUESTION)
    time.sleep(1)
    click(row("Attention"), dx=40)
    time.sleep(1)
    shot(f"{PHASE}-04-question", keep=True)
    question = words_of(f"{PHASE}-04-question")
    if "port" not in question or "8080" not in question:
        failed.append("question code")

    open_item("Fix *_a_* in <b> #1.  Go on?", PLAIN)
    time.sleep(1)
    click(row("Attention"), dx=40)
    time.sleep(1)
    shot(f"{PHASE}-05-plain", keep=True)
    plain = words_of(f"{PHASE}-05-plain")
    if "Fix" not in plain or "Go on" not in plain:
        failed.append("plain summary")
    if "*_a_*" in plain or "<b>" in plain:
        note("   summary kept markup marks")

    try:
        click(see("Keep going", start=True, wait=4))
        time.sleep(0.6)
        shot(f"{PHASE}-06-option", keep=True)
    except LookupError:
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
