#!/usr/bin/env python3
"""Start the published kimi binary in tmux against a local scripted model and keep what it does."""

import json
import os
import shutil
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

OUT = Path(os.environ.get("OUT", "walk-out"))
ROOT = Path(__file__).resolve().parents[2]
WORK = OUT / "work"
HOME = OUT / "homes"
HOOK = OUT / "hook.py"
PORT = 8765
BASE = f"http://127.0.0.1:{PORT}/v1"

EVENTS = [
    "PreToolUse",
    "PostToolUse",
    "PostToolUseFailure",
    "PermissionRequest",
    "PermissionResult",
    "UserPromptSubmit",
    "UserPromptQueued",
    "TurnStarted",
    "Stop",
    "StopFailure",
    "Interrupt",
    "SessionStart",
    "SessionEnd",
    "SubagentStart",
    "SubagentStop",
    "TaskStarted",
    "PreCompact",
    "PostCompact",
    "Notification",
    "PostToolBatch",
    "CwdChanged",
]


def log(line):
    print(line, flush=True)
    with (OUT / "run.log").open("a") as fh:
        fh.write(line + "\n")


def rel(path):
    text = str(path)
    for src, dst in (
        (str(OUT), "$OUT"),
        (str(WORK), "$WORK"),
        (str(ROOT), "$REPO"),
        (os.path.expanduser("~"), "$USERHOME"),
    ):
        text = text.replace(src, dst)
    return text


def save(name, text):
    path = OUT / name
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(rel(text) if isinstance(text, str) else text)
    return path


def run(args, timeout=30, env=None, cwd=None):
    try:
        done = subprocess.run(
            args,
            cwd=cwd,
            env=env,
            text=True,
            capture_output=True,
            timeout=timeout,
            check=False,
        )
        return done.returncode, done.stdout, done.stderr
    except subprocess.TimeoutExpired as err:
        out = err.stdout or ""
        err_text = err.stderr or ""
        if isinstance(out, bytes):
            out = out.decode("utf-8", "replace")
        if isinstance(err_text, bytes):
            err_text = err_text.decode("utf-8", "replace")
        return 124, out, err_text + "\nTIMEOUT\n"


def text_of(message):
    content = message.get("content")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for part in content:
            if isinstance(part, dict):
                parts.append(str(part.get("text") or part.get("content") or ""))
        return "\n".join(parts)
    return ""


def last_user(messages):
    for message in reversed(messages):
        if message.get("role") == "user":
            return text_of(message)
    return ""


def tool_messages_after_user(messages):
    start = 0
    for index, message in enumerate(messages):
        if message.get("role") == "user":
            start = index
    return [message for message in messages[start + 1 :] if message.get("role") == "tool"]


class Model(threading.Thread):
    def __init__(self):
        super().__init__(daemon=True)
        self.requests = []
        self.lock = threading.Lock()
        self.server = ThreadingHTTPServer(("127.0.0.1", PORT), self.handler())

    def handler(self):
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, fmt, *args):
                return

            def do_POST(self):
                length = int(self.headers.get("Content-Length", "0"))
                raw = self.rfile.read(length)
                try:
                    body = json.loads(raw.decode("utf-8"))
                except json.JSONDecodeError:
                    body = {}
                arrived = time.time()
                status, action, hold = outer.answer(body)
                stream = body.get("stream") is not False
                payload = action if status != 200 else render(action, stream)
                if hold:
                    time.sleep(hold)
                data = payload.encode("utf-8")
                try:
                    self.send_response(status)
                    if status == 429:
                        self.send_header("Retry-After", "42")
                    kind = "text/event-stream" if status == 200 and body.get("stream") is not False else "application/json"
                    if status != 200:
                        kind = "application/json"
                    self.send_header("Content-Type", kind)
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                except OSError:
                    pass
                with outer.lock:
                    messages = body.get("messages") or []
                    last = messages[-1] if messages else {}
                    outer.requests.append(
                        {
                            "t": arrived,
                            "path": self.path,
                            "stream": body.get("stream"),
                            "model": body.get("model"),
                            "tools": [
                                (tool.get("function") or {}).get("name")
                                for tool in body.get("tools") or []
                                if isinstance(tool, dict)
                            ],
                            "lastRole": last.get("role"),
                            "last": text_of(last)[:240],
                            "status": status,
                            "hold": hold,
                        }
                    )

        return Handler

    def run(self):
        self.server.serve_forever()

    def answer(self, body):
        messages = body.get("messages") or []
        user = last_user(messages)
        if "ERR-400" in user:
            return 400, json.dumps({"error": {"message": "bad model request", "type": "invalid_request_error"}}), 0
        if "ERR-429" in user:
            return 429, json.dumps(
                {"error": {"message": "usage limit reached, retry in 42 seconds", "type": "rate_limit_error"}}
            ), 0
        if "CASE-TOOLS" in user:
            return 200, self.tools(messages), 0
        if "CASE-DENY" in user or "CASE-FAIL" in user or "CASE-MISSING" in user:
            if tool_messages_after_user(messages):
                return 200, {"kind": "text", "content": "hook-case-done"}, 0
            marker = WORK / (user.split()[0].lower() + ".txt")
            return 200, {"kind": "tool", "name": "Bash", "args": {"command": f"printf ran > {marker}"}}, 0
        if "CASE-IMAGE" in user:
            if tool_messages_after_user(messages):
                return 200, {"kind": "text", "content": "image-case-done"}, 0
            return 200, {"kind": "tool", "name": "Read", "args": {"path": str(WORK / "dot.png")}}, 0
        if "SLOW-WIRE" in user:
            return 200, {"kind": "text", "content": "slow-done", "reasoning": "hidden-thought"}, 8
        if "SLOW-WHILE" in user:
            return 200, {"kind": "text", "content": "slow-while-done"}, 8
        if "SLOW-STOP" in user:
            return 200, {"kind": "text", "content": "should-not-finish"}, 8
        if "WHILE-IT-WORKS" in user:
            return 200, {"kind": "text", "content": "took-while"}, 0
        if "AFTER-STOP" in user:
            return 200, {"kind": "text", "content": "after-stop-seen"}, 0
        if "SECOND-CASE" in user:
            return 200, {"kind": "text", "content": "second-seen"}, 0
        if "HELLO-CASE" in user:
            return 200, {"kind": "text", "content": "done-hello", "reasoning": "hidden-thought"}, 0
        return 200, {"kind": "text", "content": "ok"}, 0

    def tools(self, messages):
        done = tool_messages_after_user(messages)
        note = str(WORK / "note.txt")
        if len(done) == 0:
            return {"kind": "tool", "name": "Bash", "args": {"command": f"printf shell-ok > {WORK / 'out.txt'}; sleep 3"}}
        if len(done) == 1:
            return {"kind": "tool", "name": "Read", "args": {"path": note}}
        if len(done) == 2:
            return {
                "kind": "tool",
                "name": "Edit",
                "args": {"path": note, "old_string": "read-me", "new_string": "edited-ok"},
            }
        return {"kind": "text", "content": "tools-done"}


def chunk(obj):
    body = {"id": "x", "object": "chat.completion.chunk", "created": 1, "model": "fake-model"}
    body.update(obj)
    return f"data: {json.dumps(body)}\n\n"


def reply(content, reasoning=None):
    parts = []
    if reasoning:
        parts.append(
            chunk(
                {
                    "choices": [
                        {"index": 0, "delta": {"role": "assistant", "reasoning_content": reasoning}, "finish_reason": None}
                    ]
                }
            )
        )
    parts.append(
        chunk({"choices": [{"index": 0, "delta": {"role": "assistant", "content": content}, "finish_reason": None}]})
    )
    parts.append(
        chunk(
            {
                "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
                "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
            }
        )
    )
    return "".join(parts) + "data: [DONE]\n\n"


CALLS = 0


def tool(name, args):
    global CALLS
    CALLS += 1
    call = {
        "index": 0,
        "id": f"call_{CALLS}",
        "type": "function",
        "function": {"name": name, "arguments": json.dumps(args)},
    }
    return (
        chunk(
            {
                "choices": [
                    {"index": 0, "delta": {"role": "assistant", "tool_calls": [call]}, "finish_reason": None}
                ]
            }
        )
        + chunk(
            {
                "choices": [{"index": 0, "delta": {}, "finish_reason": "tool_calls"}],
                "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
            }
        )
        + "data: [DONE]\n\n"
    )


def render(action, stream):
    if action["kind"] == "tool":
        args = json.dumps(action["args"])
        if stream:
            return tool(action["name"], action["args"])
        global CALLS
        CALLS += 1
        call_id = f"call_{CALLS}"
        message = {
            "role": "assistant",
            "content": None,
            "tool_calls": [
                {"id": call_id, "type": "function", "function": {"name": action["name"], "arguments": args}}
            ],
        }
        finish = "tool_calls"
    else:
        if stream:
            return reply(action["content"], action.get("reasoning"))
        message = {"role": "assistant", "content": action["content"]}
        if action.get("reasoning"):
            message["reasoning_content"] = action["reasoning"]
        finish = "stop"
    return json.dumps(
        {
            "id": "x",
            "object": "chat.completion",
            "choices": [{"index": 0, "message": message, "finish_reason": finish}],
            "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
        }
    )


def write_hook():
    HOOK.write_text(
        """#!/usr/bin/env python3
import json, os, sys
raw = sys.stdin.read()
mode = sys.argv[1] if len(sys.argv) > 1 else "log"
path = os.environ["HOOK_LOG"]
with open(path, "a") as fh:
    fh.write(json.dumps({"mode": mode, "raw": raw}) + "\\n")
if mode == "fail":
    sys.exit(1)
if mode == "deny":
    try:
        data = json.loads(raw or "{}")
    except json.JSONDecodeError:
        data = {}
    if data.get("toolName") == "Bash" or data.get("tool_name") == "Bash":
        sys.stderr.write("refused by hook\\n")
        sys.exit(2)
sys.exit(0)
"""
    )
    HOOK.chmod(0o755)


def hooks_toml(command):
    blocks = []
    for event in EVENTS:
        blocks.append(f'[[hooks]]\nevent = "{event}"\ncommand = "{command}"\ntimeout = 10\n')
    return "\n".join(blocks)


def env_for(home, hook_log, status="1"):
    env = os.environ.copy()
    env.update(
        {
            "KIMI_CODE_HOME": str(home),
            "KIMI_MODEL_NAME": "fake-model",
            "KIMI_MODEL_BASE_URL": BASE,
            "KIMI_MODEL_API_KEY": "not-a-secret",
            "KIMI_MODEL_PROVIDER_TYPE": "openai",
            "KIMI_CODE_MODEL_STREAM": "1",
            "KIMI_CODE_TRUST_WORKSPACE": "1",
            "KIMI_CODE_MODEL_CATALOG_REFRESH_ON_START": "0",
            "PI_PROGRAM_STATUS": status,
            "HOOK_LOG": str(hook_log),
            "TERM": "xterm-256color",
        }
    )
    return env


def tmux(sess, *args):
    subprocess.check_call(["tmux", *args, "-t", sess] if args[:1] != ("new-session",) else ["tmux", *args])


def new_session(name):
    subprocess.run(["tmux", "kill-session", "-t", name], check=False, capture_output=True)
    subprocess.check_call(
        [
            "tmux",
            "new-session",
            "-d",
            "-s",
            name,
            "-x",
            "100",
            "-y",
            "36",
            "--",
            "bash",
            "--noprofile",
            "--norc",
        ]
    )


def pipe_to(name, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    subprocess.check_call(["tmux", "pipe-pane", "-t", name, "-o", f"cat >> {path}"])


def capture(name, history=400):
    return subprocess.check_output(
        ["tmux", "capture-pane", "-t", name, "-p", "-S", f"-{history}"],
        text=True,
        errors="replace",
    )


def capture_esc(name):
    return subprocess.check_output(
        ["tmux", "capture-pane", "-t", name, "-p", "-e", "-S", "-80"],
        text=True,
        errors="replace",
    )


def send_text(name, text):
    subprocess.check_call(["tmux", "send-keys", "-t", name, "-l", "--", text])


def send_key(name, key):
    subprocess.check_call(["tmux", "send-keys", "-t", name, key])


def wait_for(name, needle, seconds):
    deadline = time.time() + seconds
    last = ""
    while time.time() < deadline:
        last = capture(name)
        if needle in last:
            return last, True
        time.sleep(0.4)
    return last, False


def start_kimi(name, home, args, status="1"):
    new_session(name)
    pipe = OUT / "raw" / f"{name}.bin"
    pipe_to(name, pipe)
    hook_log = home / "hook.log"
    hook_log.parent.mkdir(parents=True, exist_ok=True)
    prefix = " ".join(
        [
            "cd",
            str(WORK),
            "&&",
            "KIMI_CODE_HOME=" + str(home),
            "KIMI_MODEL_NAME=fake-model",
            "KIMI_MODEL_BASE_URL=" + BASE,
            "KIMI_MODEL_API_KEY=not-a-secret",
            "KIMI_MODEL_PROVIDER_TYPE=openai",
            "KIMI_CODE_MODEL_STREAM=1",
            "KIMI_CODE_TRUST_WORKSPACE=1",
            "KIMI_CODE_MODEL_CATALOG_REFRESH_ON_START=0",
            "PI_PROGRAM_STATUS=" + status,
            "HOOK_LOG=" + str(hook_log),
            shutil.which("kimi") or "kimi",
            *args,
        ]
    )
    send_text(name, prefix)
    send_key(name, "Enter")
    return pipe


def stop_session(name):
    subprocess.run(["tmux", "pipe-pane", "-t", name], check=False, capture_output=True)
    subprocess.run(["tmux", "kill-session", "-t", name], check=False, capture_output=True)


def wires(home):
    return sorted(Path(home).rglob("wire.jsonl"))


def sample_wire(home, seconds, dest):
    rows = []
    end = time.time() + seconds
    while time.time() < end:
        files = []
        for path in wires(home):
            lines = path.read_text(errors="replace").splitlines()
            last = ""
            if lines:
                try:
                    last = json.loads(lines[-1]).get("type", "")
                except json.JSONDecodeError:
                    last = "unparsed"
            files.append({"path": rel(path), "lines": len(lines), "last": last})
        rows.append({"t": round(seconds - (end - time.time()), 3), "files": files})
        time.sleep(0.2)
    save(dest, json.dumps(rows, indent=2))


def copy_wires(home, dest_name):
    copied = []
    for path in wires(home):
        target = OUT / dest_name / rel(path.relative_to(home))
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(rel(path.read_text(errors="replace")))
        copied.append(rel(target))
    return copied


def command_notes():
    code, out, err = run(["kimi", "--version"], timeout=20)
    save("commands/version.txt", f"exit {code}\n{out}\n{err}")
    code, out, err = run(["kimi", "--help"], timeout=20)
    save("commands/help.txt", f"exit {code}\n{out}\n{err}")
    code, out, err = run(["kimi", "provider", "--help"], timeout=20)
    save("commands/provider-help.txt", f"exit {code}\n{out}\n{err}")
    code, out, err = run(["kimi", "session", "--help"], timeout=20)
    save("commands/session-help.txt", f"exit {code}\n{out}\n{err}")
    home = HOME / "list"
    home.mkdir(parents=True, exist_ok=True)
    env = env_for(home, home / "hook.log")
    code, out, err = run(["kimi", "provider", "list"], timeout=25, env=env, cwd=WORK)
    save("commands/provider-list.txt", f"exit {code}\n{out}\n{err}")
    code, out, err = run(["kimi", "provider", "catalog", "list"], timeout=25, env=env, cwd=WORK)
    save("commands/catalog-list.txt", f"exit {code}\n{out}\n{err}")
    code, out, err = run(["kimi", "session", "list", "--json"], timeout=25, env=env, cwd=WORK)
    save("commands/session-list-empty.txt", f"exit {code}\n{out}\n{err}")


def chosen_id():
    home = HOME / "chosen"
    home.mkdir(parents=True, exist_ok=True)
    start_kimi("chosen", home, ["--auto", "-S", "brand-new-id"])
    screen, _ = wait_for("chosen", "Welcome to Kimi Code", 12)
    if "Welcome to Kimi Code" not in screen:
        time.sleep(3)
        screen = capture("chosen")
    save("screens/chosen-id.txt", screen)
    save("screens/chosen-id.esc.txt", capture_esc("chosen"))
    stop_session("chosen")


def ready_screen(name, seconds):
    screen, ready = wait_for(name, "Welcome to Kimi Code", seconds)
    if not ready and "Trust and continue" in screen:
        log(name + ": trust dialog is up; choosing Trust and continue")
        send_key(name, "Enter")
        screen, ready = wait_for(name, "Welcome to Kimi Code", seconds)
    return screen, ready


def hook_trial(name, write):
    home = HOME / name
    home.mkdir(parents=True, exist_ok=True)
    write(home, OUT / "hooks" / f"{name}.jsonl")
    start_kimi(name, home, ["--auto"])
    screen, ready = ready_screen(name, 25)
    save(f"screens/hook-{name}.txt", screen)
    stop_session(name)
    real = home / "hook.log"
    text = real.read_text(errors="replace") if real.exists() else ""
    save(f"hooks/{name}-grew.txt", f"ready={ready}\nbytes={len(text)}\n{text[:4000]}")
    return len(text)


def place_hooks(command, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(hooks_toml(command))


def main_session(model):
    home = HOME / "main"
    home.mkdir(parents=True, exist_ok=True)
    hook_log = OUT / "hooks" / "main.jsonl"
    place_hooks(f"python3 {HOOK} log", home / "config.toml")
    os.environ["HOOK_LOG"] = str(hook_log)
    start_kimi("main", home, ["--auto"])
    screen, ready = ready_screen("main", 50)
    save("screens/01-welcome.txt", screen)
    save("screens/01-welcome.esc.txt", capture_esc("main"))
    if not ready:
        log("welcome not seen")
        return False
    if "not set, run /login" in screen or "sign in" in screen.lower():
        save("screens/account.txt", screen)
        log("account wall")
        return False
    send_text("main", "HELLO-CASE")
    send_key("main", "Enter")
    screen, seen = wait_for("main", "done-hello", 40)
    save("screens/02-hello.txt", screen)
    log(f"hello seen={seen}")
    send_text("main", "SECOND-CASE")
    send_key("main", "Enter")
    screen, seen = wait_for("main", "second-seen", 40)
    save("screens/03-second.txt", screen)
    log(f"second seen={seen}")
    sampler = threading.Thread(target=sample_wire, args=(home, 7, "wire/slow-samples.json"), daemon=True)
    sampler.start()
    send_text("main", "SLOW-WIRE")
    send_key("main", "Enter")
    screen, seen = wait_for("main", "slow-done", 30)
    sampler.join(timeout=12)
    save("screens/04-slow.txt", screen)
    log(f"slow seen={seen}")
    tool_sampler = threading.Thread(target=sample_wire, args=(home, 5, "wire/tools-samples.json"), daemon=True)
    tool_sampler.start()
    send_text("main", "CASE-TOOLS")
    send_key("main", "Enter")
    screen, seen = wait_for("main", "tools-done", 50)
    tool_sampler.join(timeout=8)
    save("screens/05-tools.txt", screen)
    log(f"tools seen={seen} out={(WORK / 'out.txt').read_text() if (WORK / 'out.txt').exists() else 'missing'} note={(WORK / 'note.txt').read_text() if (WORK / 'note.txt').exists() else 'missing'}")
    send_text("main", "SLOW-WHILE")
    send_key("main", "Enter")
    time.sleep(2)
    send_text("main", "WHILE-IT-WORKS please wait")
    send_key("main", "Enter")
    screen, seen = wait_for("main", "took-while", 30)
    save("screens/06-while.txt", screen)
    log(f"while seen={seen}")
    send_text("main", "SLOW-STOP")
    send_key("main", "Enter")
    time.sleep(2)
    send_key("main", "C-c")
    time.sleep(1)
    save("screens/07-stopped.txt", capture("main"))
    send_text("main", "AFTER-STOP")
    send_key("main", "Enter")
    screen, seen = wait_for("main", "after-stop-seen", 30)
    save("screens/08-after-stop.txt", screen)
    log(f"after stop seen={seen}")
    send_text("main", "ERR-400")
    send_key("main", "Enter")
    time.sleep(6)
    save("screens/09-400.txt", capture("main"))
    send_text("main", "ERR-429")
    send_key("main", "Enter")
    time.sleep(6)
    save("screens/10-429.txt", capture("main"))
    send_text("main", "CASE-IMAGE")
    send_key("main", "Enter")
    screen, seen = wait_for("main", "image-case-done", 30)
    save("screens/10b-image.txt", screen)
    log("image seen=%s" % seen)
    send_text("main", "HALF-LINE")
    time.sleep(0.4)
    save("screens/11-half.txt", capture("main"))
    send_key("main", "C-c")
    time.sleep(0.4)
    save("screens/12-half-cleared.txt", capture("main"))
    time.sleep(2)
    code, out, err = run(["kimi", "session", "list", "--json"], timeout=20, env=env_for(home, hook_log), cwd=WORK)
    save("commands/session-list.json", f"exit {code}\n{out}\n{err}")
    session_id = ""
    try:
        rows = json.loads(out)
        if rows:
            session_id = rows[0].get("id", "")
    except json.JSONDecodeError:
        session_id = ""
    save("commands/session-id.txt", session_id or "none")
    send_key("main", "C-c")
    time.sleep(0.2)
    send_key("main", "C-c")
    time.sleep(2)
    save("screens/13-closed.txt", capture("main"))
    stop_session("main")
    copy_wires(home, "wire/main")
    real_log = home / "hook.log"
    if real_log.exists():
        save("hooks/main.jsonl", real_log.read_text(errors="replace"))
    if not session_id:
        log("no session id")
        return True
    start_kimi("resume", home, ["--auto", "-S", session_id])
    screen, seen = wait_for("resume", "done-hello", 40)
    save("screens/14-resume.txt", screen)
    log(f"resume saw previous={seen} id={session_id}")
    stop_session("resume")
    main_log = home / "hook.log"
    before = main_log.read_text(errors="replace").count("\n") if main_log.exists() else 0
    silent = HOME / "silent"
    silent.mkdir(parents=True, exist_ok=True)
    start_kimi("silent", silent, ["--auto"])
    ready_screen("silent", 30)
    stop_session("silent")
    after = main_log.read_text(errors="replace").count("\n") if main_log.exists() else 0
    silent_log = silent / "hook.log"
    save(
        "hooks/silent.txt",
        f"main-lines-before={before}\nmain-lines-after={after}\nsilent-bytes={silent_log.stat().st_size if silent_log.exists() else 0}\n",
    )
    return True


def hook_cases():
    command = f"python3 {HOOK} log"
    # Ways that are not the home config.toml.
    def project_file(home, log_path):
        place_hooks(f"python3 {HOOK} log", WORK / "config.toml")

    def project_dot(home, log_path):
        place_hooks(f"python3 {HOOK} log", WORK / ".kimi-code" / "config.toml")

    def home_fragment(home, log_path):
        place_hooks(f"python3 {HOOK} log", home / "config.d" / "hooks.toml")

    WORK.joinpath("config.toml").unlink(missing_ok=True)
    shutil.rmtree(WORK / ".kimi-code", ignore_errors=True)
    hook_trial("project-config", project_file)
    WORK.joinpath("config.toml").unlink(missing_ok=True)
    hook_trial("project-dot", project_dot)
    shutil.rmtree(WORK / ".kimi-code", ignore_errors=True)
    hook_trial("home-fragment", home_fragment)

    managed = Path("/etc/kimi/code/config.toml")
    try:
        subprocess.check_call(["sudo", "mkdir", "-p", "/etc/kimi/code"])
        text = hooks_toml(f"python3 {HOOK} log")
        subprocess.run(["sudo", "tee", str(managed)], input=text, text=True, check=True, capture_output=True)
        subprocess.check_call(["sudo", "chmod", "644", str(managed)])
        hook_trial("managed", lambda home, log_path: None)
    except (subprocess.CalledProcessError, PermissionError) as err:
        save("hooks/managed-error.txt", str(err))
    finally:
        subprocess.run(["sudo", "rm", "-f", str(managed)], check=False)

    # Deny, fail, and a missing command. Each has its own home and a hooks file there.
    for name, mode in (("deny", "deny"), ("fail", "fail"), ("missing", "missing")):
        home = HOME / name
        home.mkdir(parents=True, exist_ok=True)
        if mode == "missing":
            cmd = "no-such-kimi-hook"
        else:
            cmd = f"python3 {HOOK} {mode}"
        place_hooks(cmd, home / "config.toml")
        start_kimi(name, home, ["--auto"])
        screen, ready = ready_screen(name, 40)
        save(f"screens/hook-{name}-welcome.txt", screen)
        if ready:
            send_text(name, f"CASE-{name.upper()} now")
            send_key(name, "Enter")
            end, seen = wait_for(name, "hook-case-done", 30)
            save(f"screens/hook-{name}.txt", end)
            log(f"{name} ready={ready} done={seen}")
        else:
            log(f"{name} did not reach welcome")
        stop_session(name)
        marker = WORK / f"case-{name}.txt"
        save(f"hooks/{name}-marker.txt", marker.read_text() if marker.exists() else "file absent")
        real = home / "hook.log"
        if real.exists():
            save(f"hooks/{name}.jsonl", real.read_text(errors="replace"))
        copy_wires(home, f"wire/{name}")


def osc_probe():
    for status in ("1", "0"):
        home = HOME / f"osc-{status}"
        home.mkdir(parents=True, exist_ok=True)
        start_kimi(f"osc{status}", home, ["--auto"], status=status)
        ready_screen(f"osc{status}", 30)
        save(f"screens/osc-{status}.esc.txt", capture_esc(f"osc{status}"))
        stop_session(f"osc{status}")
        raw = OUT / "raw" / f"osc{status}.bin"
        data = raw.read_bytes() if raw.exists() else b""
        hits = data.count(b"7501")
        save(f"screens/osc-{status}-count.txt", f"bytes={len(data)} 7501={hits}\n")


def dump_model(model):
    with model.lock:
        rows = list(model.requests)
    save("model.jsonl", "".join(json.dumps(row) + "\n" for row in rows))


def prepare():
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)
    WORK.mkdir()
    HOME.mkdir()
    (WORK / "note.txt").write_text("read-me\n")
    # 1x1 png
    (WORK / "dot.png").write_bytes(
        bytes.fromhex(
            "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082"
        )
    )
    write_hook()


def main():
    prepare()
    model = Model()
    model.start()
    try:
        command_notes()
        chosen_id()
        # A start with no config file, to see whether the screen comes up and whether kimi writes one.
        bare = HOME / "bare"
        bare.mkdir()
        start_kimi("bare", bare, ["--auto"])
        screen, ready = ready_screen("bare", 50)
        save("screens/00-bare.txt", screen)
        stop_session("bare")
        written = sorted(p.name for p in bare.iterdir()) if bare.exists() else []
        save("screens/00-bare-home.txt", "ready=%s\n%s\n" % (ready, "\n".join(written)))
        if not ready or "not set, run /login" in screen:
            save("screens/account.txt", screen)
            log("stopped: bare start did not reach a usable screen")
            return
        continued = main_session(model)
        log("main continued=%s" % continued)
        hook_cases()
        osc_probe()
    finally:
        dump_model(model)
        model.server.shutdown()
        log("done")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        import traceback

        OUT.mkdir(parents=True, exist_ok=True)
        save("error.txt", traceback.format_exc())
        raise
