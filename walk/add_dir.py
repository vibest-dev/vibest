# Does `vibe --add-dir DIR` load DIR/.vibe/hooks.toml for one start, and what else does the folder bring?
# The real program in tmux, a scripted model, a fresh home, no account.
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import record_vibe as r

OUT = Path(os.environ["OUT"])
HOME = Path.home()
VIBE = HOME / ".vibe"
ADD = HOME / ".vibest" / "harnesses" / "vibe-add"
SHOP = HOME / "shop"
LOG = OUT / "hooks.jsonl"


def say(text):
    print("\n===== " + text, flush=True)


def steps(user, done):
    plan = {
        "WALK_TOOLS": [("bash", {"command": "cat stock.js"}), ("read_file", {"path": str(SHOP / "stock.js")})],
        "WALK_REFUSE": [("write_file", {"path": str(SHOP / "secret.md"), "content": "no\n"})],
        "WALK_ADDED": [("write_file", {"path": str(ADD / ".vibe" / "by-the-model.txt"), "content": "written\n"})],
    }
    for marker, calls in plan.items():
        if marker in user and done < len(calls):
            return r.reply_tool(*calls[done])
    return r.reply_text("finished " + user.split()[0] if user.split() else "finished")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        return

    def do_GET(self):
        r.send_json(self, 200, {"object": "list", "data": [{"id": "fake-1", "object": "model"}]})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
        with (OUT / "model.jsonl").open("a") as log:
            log.write(json.dumps(body) + "\n")
        user = r.last_user(body)
        if "WALK_ERROR" in user:
            return r.send_json(self, 400, {"error": {"message": "the scripted model is broken", "type": "invalid_request_error"}})
        if not body.get("stream", True):
            return r.send_json(self, 200, {"id": "x", "object": "chat.completion", "model": "fake-1", "choices": [{"index": 0, "message": {"role": "assistant", "content": "ok"}, "finish_reason": "stop"}], "usage": r.usage()})
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        self.wfile.write(steps(user, r.tool_returns(body, user)))


HOOK = """import json, os, sys
name = sys.argv[1]
raw = sys.stdin.read()
with open(os.environ["HOOK_LOG"], "a") as handle:
    handle.write(json.dumps({"hook": name, "run": os.environ.get("RUN"), "stdin": json.loads(raw)}) + "\\n")
if name == "pre_tool" and "secret.md" in raw:
    print(json.dumps({"decision": "deny", "reason": "refused-by-walk"}))
"""


def setup():
    OUT.mkdir(parents=True, exist_ok=True)
    VIBE.mkdir()
    (VIBE / "config.toml").write_text(
        'active_model = "fake"\nenable_telemetry = false\nenable_model_catalog = false\nenable_builtin_models = false\n'
        'enable_auto_update = false\nenable_update_checks = false\n\n[[providers]]\nname = "fake"\n'
        'api_base = "http://127.0.0.1:8931/v1"\napi_key_env_var = "VIBE_FAKE_KEY"\napi_style = "openai"\nbackend = "generic"\n'
        'emits_finish_reason = true\n\n[[models]]\nname = "fake-1"\nprovider = "fake"\nalias = "fake"\n'
        'temperature = 0.0\ninput_price = 0.0\noutput_price = 0.0\n'
    )
    (VIBE / ".env").write_text("VIBE_FAKE_KEY=local-fake-key\n")
    (VIBE / "hooks.toml").write_text('# my own hook\n[[hooks]]\nname = "mine"\ntype = "post_tool"\ncommand = "echo mine >> %s"\n' % (OUT / "mine.log"))
    (ADD / ".vibe").mkdir(parents=True)
    script = ADD.parent / "walk-hook.py"
    script.write_text(HOOK)
    blocks = []
    for name in ("session_start", "pre_agent", "pre_tool", "post_tool", "post_agent", "notification"):
        block = '[[hooks]]\nname = "vibest_%s"\ntype = "%s"\ncommand = %s\n' % (name, name, json.dumps("python3 %s %s" % (script, name)))
        blocks.append(block + ("strict = true\n" if name == "pre_tool" else ""))
    (ADD / ".vibe" / "hooks.toml").write_text("\n".join(blocks))
    SHOP.mkdir()
    (SHOP / "stock.js").write_text("export const stock = 1\n")
    (SHOP / "AGENTS.md").write_text("Count the stock twice.\n")
    for args in (["init", "-q", "-b", "main"], ["add", "-A"], ["-c", "user.name=Sam", "-c", "user.email=sam@example.com", "commit", "-qm", "start"]):
        subprocess.run(["git", *args], cwd=SHOP, check=True)


def snapshot(root):
    return {
        str(p.relative_to(root)): hashlib.sha256(p.read_bytes()).hexdigest()[:12]
        for p in sorted(root.rglob("*"))
        if p.is_file()
    }


def tmux(*args):
    return subprocess.run(["tmux", *args], capture_output=True, text=True).stdout


def start(run, args):
    env = ["HOOK_LOG=%s" % LOG, "RUN=%s" % run, "VIBE_FAKE_KEY=local-fake-key"]
    command = " ".join(["env", *env, "vibe", *("'%s'" % a for a in args)])
    tmux("new-session", "-d", "-s", run, "-x", "140", "-y", "45", "-c", str(SHOP), command)
    tmux("set-option", "-t", run, "remain-on-exit", "on")


def screen(run, name):
    text = tmux("capture-pane", "-p", "-t", run, "-S", "-200")
    (OUT / ("screen-%s.txt" % name)).write_text(text)
    print("--- screen " + name)
    print("\n".join(line for line in text.splitlines() if line.strip())[-2500:], flush=True)


def hooks(run):
    if not LOG.exists():
        return []
    return [h for h in map(json.loads, LOG.read_text().splitlines()) if h["run"] == run]


def ends(run):
    return sum(h["hook"] == "post_agent" or (h["hook"] == "notification" and h["stdin"].get("notification_type") == "turn_failed") for h in hooks(run))


def wait(run, count, seconds=60):
    end = time.time() + seconds
    while time.time() < end and ends(run) < count:
        time.sleep(0.3)
    time.sleep(2)


def paste(run, text):
    tmux("set-buffer", "-b", "walk", text)
    tmux("paste-buffer", "-p", "-b", "walk", "-t", run)
    time.sleep(0.5)


def send(run, text, seconds=60):
    before = ends(run)
    paste(run, text)
    tmux("send-keys", "-t", run, "Enter")
    wait(run, before + 1, seconds)


def report(run):
    print("hooks of %s: %s" % (run, [h["hook"] + (":" + str(h["stdin"].get("source") or h["stdin"].get("notification_type") or h["stdin"].get("tool_name") or "")) for h in hooks(run)]))


def main():
    setup()
    server = ThreadingHTTPServer(("127.0.0.1", 8931), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    before, added = snapshot(VIBE), snapshot(ADD)
    session = str(uuid.uuid4())
    base = ["--trust", "--auto-approve"]

    say("a new start with --add-dir")
    start("new", [*base, "--add-dir", str(ADD), "--session-id", session, "--", "WALK_TOOLS look"])
    wait("new", 1, 90)
    screen("new", "start")
    send("new", "WALK_SECOND again")
    send("new", "WALK_REFUSE please")
    screen("new", "refused")
    print("secret.md exists:", (SHOP / "secret.md").exists())
    send("new", "WALK_ADDED please")
    print("model could write into the added folder:", (ADD / ".vibe" / "by-the-model.txt").exists())
    send("new", "WALK_ERROR please")
    screen("new", "error")
    report("new")
    for name, text in (("mention-hooks", "@hooks"), ("mention-vibe", "@vibe"), ("mention-path", "@" + str(ADD) + "/"), ("mention-model", "@by-the")):
        paste("new", text)
        time.sleep(3)
        screen("new", name)
        tmux("send-keys", "-t", "new", "Escape")
        time.sleep(0.5)
        tmux("send-keys", "-t", "new", "C-c")
        time.sleep(0.5)
    for name in ("/status", "/hooks"):
        paste("new", name)
        tmux("send-keys", "-t", "new", "Enter")
        time.sleep(3)
        screen("new", name[1:])
        tmux("send-keys", "-t", "new", "Escape")
        time.sleep(1)
    tmux("kill-session", "-t", "new")

    say("resume with --add-dir")
    start("again", [*base, "--add-dir", str(ADD), "--resume", session])
    time.sleep(10)
    send("again", "WALK_TOOLS once more")
    screen("again", "resume")
    report("again")
    tmux("kill-session", "-t", "again")

    say("resume without --add-dir")
    start("bare", [*base, "--resume", session])
    time.sleep(10)
    seen = len((OUT / "model.jsonl").read_text().splitlines())
    paste("bare", "WALK_BARE resumed")
    tmux("send-keys", "-t", "bare", "Enter")
    time.sleep(12)
    screen("bare", "resume-without")
    report("bare")
    bare = (OUT / "model.jsonl").read_text().splitlines()[seen:]
    print("model requests: %d, naming the folder: %d" % (len(bare), sum(str(ADD) in line for line in bare)))
    tmux("kill-session", "-t", "bare")

    say("what the model is told")
    first = json.loads((OUT / "model.jsonl").read_text().splitlines()[0])
    text = "\n".join(r.text_of(m.get("content")) for m in first["messages"])
    (OUT / "first-prompt.txt").write_text(text)
    for number, line in enumerate(text.splitlines()):
        if str(ADD) in line or ".vibest" in line or "Additional working" in line:
            print(number, line)
    print("tools naming the folder:", str(ADD) in json.dumps(first.get("tools")))

    say("where the session keeps it")
    for path in (VIBE / "logs").rglob("*"):
        if path.is_file() and str(ADD) in path.read_text(errors="ignore"):
            print(path.relative_to(VIBE))

    say("what changed")
    after = snapshot(VIBE)
    changed = sorted(k for k in set(before) | set(after) if before.get(k) != after.get(k) and not k.startswith("logs/"))
    print("~/.vibe, logs aside:", changed)
    for name in ("config.toml", "hooks.toml", "trusted_folders.toml"):
        print(name, "before", before.get(name), "after", after.get(name))
    if (VIBE / "trusted_folders.toml").exists():
        print((VIBE / "trusted_folders.toml").read_text())
    print("the added folder, before", sorted(added), "after", sorted(snapshot(ADD)))
    print("repository:", subprocess.run(["git", "status", "--short"], cwd=SHOP, capture_output=True, text=True).stdout or "clean")
    print("own hook ran:", (OUT / "mine.log").read_text().count("mine") if (OUT / "mine.log").exists() else 0, "times")
    shutil.copytree(VIBE / "logs" / "session", OUT / "store")
    server.shutdown()


main()
