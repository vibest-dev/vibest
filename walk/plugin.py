# Does Vibe load vibest's own plugin from a link in ~/.vibe/plugins? The real program in tmux, a scripted model, a
# fresh home, no account. Nothing of the person is written but the link.
import hashlib
import json
import os
import re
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
VIBEST = HOME / ".vibest"
OURS = VIBEST / "harnesses" / "vibe"  # a versionless link, as vibest installs a harness
PLUGIN = VIBE / "plugins" / "vibest"
SHOP = HOME / "shop"
LOG = OUT / "hooks.jsonl"


def say(text):
    print("\n===== " + text, flush=True)


def steps(user, done):
    plan = {
        "WALK_TOOLS": [("bash", {"command": "cat stock.js"}), ("read_file", {"path": str(SHOP / "stock.js")})],
        "WALK_REFUSE": [("write_file", {"path": str(SHOP / "secret.md"), "content": "no\n"})],
        "WALK_INNER": [("run_typescript", {"code": "async function main() { return tools.file_system.write_file({ path: '%s', content: 'no' }) }" % (SHOP / "secret.md")})],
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
name, version = sys.argv[1], sys.argv[2]
raw = sys.stdin.read()
with open(os.environ["HOOK_LOG"], "a") as handle:
    handle.write(json.dumps({"hook": name, "version": version, "run": os.environ.get("RUN"), "cwd": os.getcwd(), "stdin": json.loads(raw)}) + "\\n")
if name == "pre_tool" and "secret.md" in raw:
    print(json.dumps({"decision": "deny", "reason": "refused-by-walk"}))
"""


def release(version):
    plugin = VIBEST / "versions" / version / "plugin"
    (plugin / "ai.mistral.vibe").mkdir(parents=True)
    (plugin / "plugin.json").write_text(json.dumps({
        "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
        "name": "vibest",
        "version": "1.0.%s" % version[1:],
        "description": "Reports a vibest session's work to vibestd and checks its tool calls; does nothing elsewhere",
        "extensions": {"ai.mistral.vibe": {"schemaVersion": 1}},
    }))
    blocks = []
    for name in ("session_start", "pre_agent", "pre_tool", "post_tool", "post_agent", "notification"):
        command = '[ -z "${VIBEST_SESSION_ID:-}" ] || python3 %s %s %s' % (VIBEST / "walk-hook.py", name, version)
        block = '[[hooks]]\nname = "%s"\ntype = "%s"\ncommand = %s\n' % (name, name, json.dumps(command))
        blocks.append(block + ("strict = true\n" if name == "pre_tool" else ""))
    (plugin / "ai.mistral.vibe" / "hooks.toml").write_text("\n".join(blocks))


def point(version):
    OURS.parent.mkdir(parents=True, exist_ok=True)
    if OURS.is_symlink():
        OURS.unlink()
    OURS.symlink_to(VIBEST / "versions" / version)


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
    release("v1")
    release("v2")
    (VIBEST / "walk-hook.py").write_text(HOOK)
    point("v1")
    PLUGIN.parent.mkdir()
    PLUGIN.symlink_to(OURS / "plugin")
    SHOP.mkdir()
    (SHOP / "stock.js").write_text("export const stock = 1\n")
    (SHOP / "AGENTS.md").write_text("Count the stock twice.\n")
    for args in (["init", "-q", "-b", "main"], ["add", "-A"], ["-c", "user.name=Sam", "-c", "user.email=sam@example.com", "commit", "-qm", "start"]):
        subprocess.run(["git", *args], cwd=SHOP, check=True)


def snapshot():
    return {
        str(p.relative_to(VIBE)): "link -> " + os.readlink(p) if p.is_symlink() else hashlib.sha256(p.read_bytes()).hexdigest()[:12]
        for p in sorted(VIBE.rglob("*"))
        if p.is_symlink() or p.is_file()
    }


def tmux(*args):
    return subprocess.run(["tmux", *args], capture_output=True, text=True).stdout


def start(run, args, ours=True):
    env = ["HOOK_LOG=%s" % LOG, "RUN=%s" % run, "VIBE_FAKE_KEY=local-fake-key", *(["VIBEST_SESSION_ID=walk"] if ours else [])]
    command = " ".join(["env", *env, "vibe", "--trust", "--auto-approve", *("'%s'" % a for a in args)])
    tmux("new-session", "-d", "-s", run, "-x", "140", "-y", "45", "-c", str(SHOP), command)
    tmux("set-option", "-t", run, "remain-on-exit", "on")
    time.sleep(10)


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


def paste(run, text):
    tmux("set-buffer", "-b", "walk", text)
    tmux("paste-buffer", "-p", "-b", "walk", "-t", run)
    time.sleep(0.5)


def key(run, name, rest=1.0):
    tmux("send-keys", "-t", run, name)
    time.sleep(rest)


def send(run, text, seconds=30):
    before = ends(run)
    paste(run, text)
    key(run, "Enter")
    end = time.time() + seconds
    while time.time() < end and ends(run) <= before:
        time.sleep(0.3)
    time.sleep(2)


def report(run):
    seen = ["%s@%s%s" % (h["hook"], h["version"], ":" + str(h["stdin"].get("source") or h["stdin"].get("notification_type") or h["stdin"].get("tool_name") or "") if h["hook"] in ("session_start", "pre_tool", "notification") else "") for h in hooks(run)]
    print("hooks of %s: %s" % (run, seen or "NONE"))


def command(run, text, name):
    paste(run, text)
    key(run, "Enter", 3)
    screen(run, name)


def select(run, name):
    """Moves the /plugins cursor onto the row of this plugin."""
    for _ in range(12):
        rows = [l for l in tmux("capture-pane", "-p", "-e", "-t", run).splitlines() if re.search(r"\b%s\b" % name, re.sub(r"\x1b\[[0-9;:]*m", "", l))]
        print("row:", repr(rows[-1]) if rows else None)
        if rows and ("48;" in rows[-1] or re.search(r"\x1b\[(?:[0-9;]*;)?(?:1|7)m", rows[-1])):
            return True
        key(run, "Down", 0.5)
    return False


def main():
    setup()
    server = ThreadingHTTPServer(("127.0.0.1", 8931), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    before = snapshot()
    session = str(uuid.uuid4())

    say("a new start, the plugin folder is a link to a link")
    start("new", ["--session-id", session, "--", "WALK_TOOLS look"])
    screen("new", "start")
    if not hooks("new"):
        say("NO HOOKS through the link: a real folder with the two files instead")
        command("new", "/plugins", "plugins-link-refused")
        tmux("kill-session", "-t", "new")
        PLUGIN.unlink()
        shutil.copytree(VIBEST / "versions" / "v1" / "plugin", PLUGIN)
        before = snapshot()
        session = str(uuid.uuid4())
        start("new", ["--session-id", session, "--", "WALK_TOOLS look"])
    send("new", "WALK_SECOND again")
    send("new", "WALK_REFUSE please")
    screen("new", "refused")
    print("secret.md exists after the refusal:", (SHOP / "secret.md").exists())
    send("new", "WALK_INNER please")
    print("secret.md exists after the refusal inside run_typescript:", (SHOP / "secret.md").exists())
    send("new", "WALK_ERROR please")
    screen("new", "error")
    report("new")
    print("cwd of a hook:", hooks("new")[-1]["cwd"] if hooks("new") else None)

    say("how it is shown")
    command("new", "/hooks", "hooks")
    key("new", "Escape")
    command("new", "/plugins", "plugins")
    if select("new", "vibest"):
        key("new", "Enter", 2)
        screen("new", "plugin-detail")
        key("new", "Escape")
    key("new", "Escape")

    say("an update while a session runs")
    if OURS.is_symlink() and PLUGIN.is_symlink():
        point("v2")
    else:
        shutil.copytree(VIBEST / "versions" / "v2" / "plugin", PLUGIN, dirs_exist_ok=True)
    send("new", "WALK_SECOND after the update")
    print("the running session now runs:", sorted({h["version"] for h in hooks("new")[-2:]}))
    tmux("kill-session", "-t", "new")

    say("resume")
    start("again", ["--resume", session])
    send("again", "WALK_TOOLS once more")
    screen("again", "resume")
    report("again")
    tmux("kill-session", "-t", "again")

    say("a second new session after the update")
    start("fresh", ["--", "WALK_TOOLS new"])
    report("fresh")
    tmux("kill-session", "-t", "fresh")

    say("outside vibest")
    start("outside", ["--", "WALK_TOOLS outside"], ours=False)
    screen("outside", "outside")
    report("outside")
    tmux("kill-session", "-t", "outside")

    say("what changed before anybody turned anything off")
    after = snapshot()
    changed = sorted(k for k in set(before) | set(after) if before.get(k) != after.get(k) and not k.startswith("logs/"))
    print("~/.vibe, logs aside:", changed)
    for name in ("config.toml", "hooks.toml", "trusted_folders.toml"):
        print(name, "before", before.get(name), "after", after.get(name))

    say("turned off in /plugins")
    config = (VIBE / "config.toml").read_text()
    start("off", [])
    command("off", "/plugins", "off-before")
    if select("off", "vibest"):
        key("off", "d", 4)
        screen("off", "off-after")
    key("off", "Escape")
    send("off", "WALK_TOOLS in the session that turned it off", 15)
    report("off")
    tmux("kill-session", "-t", "off")
    print("config.toml now ends:", (VIBE / "config.toml").read_text()[-300:])
    start("stays", ["--", "WALK_TOOLS next session"])
    time.sleep(5)
    report("stays")
    command("stays", "/plugins", "stays-off")
    if select("stays", "vibest"):
        key("stays", "e", 4)
        screen("stays", "on-again")
    tmux("kill-session", "-t", "stays")
    start("back", ["--", "WALK_TOOLS turned on again"])
    report("back")
    tmux("kill-session", "-t", "back")
    print("config.toml after off and on is as before:", (VIBE / "config.toml").read_text() == config)
    print((VIBE / "config.toml").read_text()[-300:])

    say("what the model is told")
    first = (OUT / "model.jsonl").read_text().splitlines()[0]
    print("the first request names vibest:", "vibest" in first, "the plugin folder:", "plugins/vibest" in first)

    print("repository:", subprocess.run(["git", "status", "--short"], cwd=SHOP, capture_output=True, text=True).stdout or "clean")
    print("own hook ran:", (OUT / "mine.log").read_text().count("mine") if (OUT / "mine.log").exists() else 0, "times")
    print("our folder, new files:", [str(p.relative_to(VIBEST)) for p in VIBEST.rglob("*") if p.is_file() and p.name not in ("walk-hook.py", "plugin.json", "hooks.toml")])
    shutil.copytree(VIBE / "logs" / "session", OUT / "store")
    server.shutdown()


main()
