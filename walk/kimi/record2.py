#!/usr/bin/env python3
"""Drive kimi in a plain PTY: paste the line, then Enter on its own."""

import json
import os
import pty
import re
import select
import shutil
import signal
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

OUT = Path(os.environ.get("OUT", "walk-out"))
WORK = OUT / "work"
HOME = OUT / "homes"
HOOK = OUT / "hook.py"
PORT = 8765
BASE = "http://127.0.0.1:%d/v1" % PORT
EVENTS = [
    "PreToolUse",
    "PostToolUse",
    "UserPromptSubmit",
    "TurnStarted",
    "Stop",
    "StopFailure",
    "Interrupt",
    "SessionStart",
]
CALLS = 0


def log(line):
    print(line, flush=True)
    with (OUT / "run.log").open("a") as fh:
        fh.write(line + "\n")


def text_of(message):
    content = message.get("content")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(str(part.get("text") or "") for part in content if isinstance(part, dict))
    return ""


def cue(messages):
    for message in reversed(messages):
        if message.get("role") != "user":
            continue
        text = text_of(message)
        if "<system-reminder>" in text:
            continue
        return text
    return ""


def tools_after(messages):
    start = 0
    for index, message in enumerate(messages):
        if message.get("role") == "user" and "<system-reminder>" not in text_of(message):
            start = index
    return [message for message in messages[start + 1 :] if message.get("role") == "tool"]


def chunk(delta, finish):
    body = {
        "id": "x",
        "object": "chat.completion.chunk",
        "created": 1,
        "model": "fake-model",
        "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
    }
    if finish:
        body["usage"] = {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}
    return "data: %s\n\n" % json.dumps(body)


def sse_text(content, reasoning=None):
    parts = []
    if reasoning:
        parts.append(chunk({"role": "assistant", "reasoning_content": reasoning}, None))
    parts.append(chunk({"role": "assistant", "content": content}, None))
    parts.append(chunk({}, "stop"))
    return "".join(parts) + "data: [DONE]\n\n"


def sse_tool(name, args):
    global CALLS
    CALLS += 1
    call = {
        "index": 0,
        "id": "call_%d" % CALLS,
        "type": "function",
        "function": {"name": name, "arguments": json.dumps(args)},
    }
    return (
        chunk({"role": "assistant", "tool_calls": [call]}, None)
        + chunk({}, "tool_calls")
        + "data: [DONE]\n\n"
    )


def plain(content, reasoning=None):
    message = {"role": "assistant", "content": content}
    if reasoning:
        message["reasoning_content"] = reasoning
    return json.dumps(
        {
            "id": "x",
            "object": "chat.completion",
            "choices": [{"index": 0, "message": message, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
        }
    )


def plain_tool(name, args):
    global CALLS
    CALLS += 1
    return json.dumps(
        {
            "id": "x",
            "object": "chat.completion",
            "choices": [
                {
                    "index": 0,
                    "message": {
                        "role": "assistant",
                        "content": None,
                        "tool_calls": [
                            {
                                "id": "call_%d" % CALLS,
                                "type": "function",
                                "function": {"name": name, "arguments": json.dumps(args)},
                            }
                        ],
                    },
                    "finish_reason": "tool_calls",
                }
            ],
        }
    )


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
                raw = self.rfile.read(int(self.headers.get("Content-Length", "0")))
                try:
                    body = json.loads(raw.decode("utf-8"))
                except json.JSONDecodeError:
                    body = {}
                arrived = time.time()
                status, action, hold = outer.answer(body)
                stream = body.get("stream") is not False
                if status == 200:
                    payload = render(action, stream)
                else:
                    payload = action
                if hold:
                    time.sleep(hold)
                data = payload.encode("utf-8")
                try:
                    self.send_response(status)
                    if status == 429:
                        self.send_header("Retry-After", "1")
                    kind = "text/event-stream" if status == 200 and stream else "application/json"
                    self.send_header("Content-Type", kind)
                    self.send_header("Content-Length", str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                except OSError:
                    pass
                messages = body.get("messages") or []
                with outer.lock:
                    outer.requests.append(
                        {
                            "t": arrived,
                            "path": self.path,
                            "stream": body.get("stream"),
                            "status": status,
                            "hold": hold,
                            "cue": cue(messages)[:180],
                        }
                    )

        return Handler

    def run(self):
        self.server.serve_forever()

    def answer(self, body):
        messages = body.get("messages") or []
        user = cue(messages)
        if "ERR-400" in user:
            return 400, json.dumps({"error": {"message": "bad model request", "type": "invalid_request_error"}}), 0
        if "ERR-429" in user:
            return 429, json.dumps(
                {"error": {"message": "usage limit reached, retry in 1 second", "type": "rate_limit_error"}}
            ), 0
        if "CASE-TOOLS" in user:
            return 200, tools_step(messages), 0
        if "CASE-SLEEP" in user:
            done = tools_after(messages)
            if done:
                return 200, {"kind": "text", "content": "sleep-done"}, 0
            return 200, {"kind": "tool", "name": "Bash", "args": {"command": "sleep 15; printf slept > %s" % (WORK / "slept.txt")}}, 0
        if "CASE-DENY" in user or "CASE-FAIL" in user or "CASE-MISSING" in user:
            if tools_after(messages):
                return 200, {"kind": "text", "content": "hook-case-done"}, 0
            marker = WORK / (user.split()[0].lower() + ".txt")
            return 200, {"kind": "tool", "name": "Bash", "args": {"command": "printf ran > %s" % marker}}, 0
        if "CASE-IMAGE" in user:
            if tools_after(messages):
                return 200, {"kind": "text", "content": "image-case-done"}, 0
            return 200, {"kind": "tool", "name": "Read", "args": {"path": str(WORK / "dot.png")}}, 0
        if "SLOW-WIRE" in user:
            return 200, {"kind": "text", "content": "slow-done", "reasoning": "hidden-thought"}, 6
        if "SLOW-STOP" in user:
            return 200, {"kind": "text", "content": "should-not-finish"}, 12
        if "WHILE-IT-WORKS" in user:
            return 200, {"kind": "text", "content": "took-while"}, 0
        if "AFTER-STOP" in user:
            return 200, {"kind": "text", "content": "after-stop-seen"}, 0
        if "AFTER-CMD" in user:
            return 200, {"kind": "text", "content": "after-cmd-seen"}, 0
        if "HELLO-CASE" in user:
            return 200, {"kind": "text", "content": "done-hello", "reasoning": "hidden-thought"}, 0
        return 200, {"kind": "text", "content": "ok"}, 0


def tools_step(messages):
    done = tools_after(messages)
    note = str(WORK / "note.txt")
    if len(done) == 0:
        return {"kind": "tool", "name": "Bash", "args": {"command": "printf shell-ok > %s; sleep 3" % (WORK / "out.txt")}}
    if len(done) == 1:
        return {"kind": "tool", "name": "Read", "args": {"path": note}}
    if len(done) == 2:
        return {"kind": "tool", "name": "Edit", "args": {"path": note, "old_string": "read-me", "new_string": "edited-ok"}}
    return {"kind": "text", "content": "tools-done"}


def render(action, stream):
    if action["kind"] == "tool":
        return sse_tool(action["name"], action["args"]) if stream else plain_tool(action["name"], action["args"])
    if stream:
        return sse_text(action["content"], action.get("reasoning"))
    return plain(action["content"], action.get("reasoning"))


def write_hook():
    HOOK.write_text(
        """#!/usr/bin/env python3
import json, os, sys
raw = sys.stdin.read()
mode = sys.argv[1] if len(sys.argv) > 1 else "log"
with open(os.environ["HOOK_LOG"], "a") as fh:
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


def hooks_toml(command_for):
    return "\n".join(
        '[[hooks]]\nevent = "%s"\ncommand = "%s"\ntimeout = 10\n' % (event, command_for(event)) for event in EVENTS
    )


def strip_ansi(data):
    text = data.decode("utf-8", "replace")
    text = re.sub(r"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)", "", text)
    text = re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", "", text)
    return text


class Term:
    def __init__(self, argv, env, cwd):
        self.buf = bytearray()
        self.osc = []
        self.lock = threading.Lock()
        master, slave = pty.openpty()
        import fcntl, struct, termios

        fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 36, 100, 0, 0))
        self.proc = subprocess.Popen(
            argv,
            stdin=slave,
            stdout=slave,
            stderr=slave,
            env=env,
            cwd=cwd,
            start_new_session=True,
        )
        os.close(slave)
        self.master = master
        self.thread = threading.Thread(target=self._read, daemon=True)
        self.thread.start()

    def _read(self):
        while True:
            try:
                ready, _, _ = select.select([self.master], [], [], 0.2)
            except (OSError, ValueError):
                break
            if not ready:
                if self.proc.poll() is not None:
                    break
                continue
            try:
                data = os.read(self.master, 65536)
            except OSError:
                break
            if not data:
                break
            with self.lock:
                self.buf.extend(data)
                for match in re.finditer(br"\x1b\]7501;[^\x07\x1b]*(?:\x07|\x1b\\)", data):
                    self.osc.append(match.group().decode("ascii", "replace"))
        try:
            os.close(self.master)
        except OSError:
            pass

    def write(self, data):
        os.write(self.master, data if isinstance(data, bytes) else data.encode())

    def recent(self):
        with self.lock:
            data = bytes(self.buf[-200000:])
        return strip_ansi(data)

    def wait_for(self, needle, timeout):
        end = time.time() + timeout
        while time.time() < end:
            if needle in self.recent():
                return True
            if self.proc.poll() is not None:
                return False
            time.sleep(0.15)
        return False

    def close(self):
        if self.proc.poll() is None:
            try:
                os.killpg(self.proc.pid, signal.SIGHUP)
            except OSError:
                pass
        try:
            self.proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(self.proc.pid, signal.SIGKILL)
            except OSError:
                pass


def send_line(term, text):
    # The text is one paste. Enter follows on its own, after the paste has landed.
    term.write(b"\x1b[200~" + text.encode() + b"\x1b[201~")
    time.sleep(0.6)
    term.write(b"\r")


def save(name, text):
    path = OUT / name
    path.parent.mkdir(parents=True, exist_ok=True)
    for src, dst in (
        (str(OUT), "$OUT"),
        (str(WORK), "$WORK"),
        (os.path.expanduser("~"), "$USERHOME"),
        ("/home/runner/work/vibest/vibest", "$REPO"),
        ("/home/runner", "$USERHOME"),
    ):
        if src:
            text = text.replace(src, dst)
    path.write_text(text)


def screen(term, name):
    save("screens/%s.txt" % name, "\n".join(term.recent().splitlines()[-70:]))


def env_base(home, extra=None):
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
            "PI_PROGRAM_STATUS": "1",
            "HOOK_LOG": str(home / "hook.log"),
            "TERM": "xterm-256color",
            "LANG": "C.UTF-8",
        }
    )
    env.pop("TMUX", None)
    if extra:
        env.update(extra)
    return env


def start(argv, home, extra=None):
    home.mkdir(parents=True, exist_ok=True)
    term = Term(argv, env_base(home, extra), WORK)
    ok = term.wait_for("Welcome to Kimi Code", 50)
    if (not ok) and "Trust and continue" in term.recent():
        send_line(term, "")
        ok = term.wait_for("Welcome to Kimi Code", 20)
    return term, ok


def wires(home):
    return sorted(Path(home).rglob("wire.jsonl"))


def poll(home, seconds, dest):
    rows = []
    end = time.time() + seconds
    t0 = time.time()
    while time.time() < end:
        files = []
        for path in wires(home):
            lines = path.read_text(errors="replace").splitlines()
            tail = []
            for line in lines[-2:]:
                try:
                    tail.append(json.loads(line).get("type"))
                except json.JSONDecodeError:
                    tail.append("?")
            files.append({"lines": len(lines), "tail": tail})
        rows.append({"t": round(time.time() - t0, 3), "files": files})
        time.sleep(0.2)
    save(dest, json.dumps(rows))


def copy_wires(home, name):
    for path in wires(home):
        save("wire/%s.jsonl" % name, path.read_text(errors="replace"))


def hook_text(home):
    path = home / "hook.log"
    return path.read_text(errors="replace") if path.exists() else ""


def prepare():
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir()
    WORK.mkdir()
    HOME.mkdir()
    (WORK / "note.txt").write_text("read-me\n")
    (WORK / "dot.png").write_bytes(
        bytes.fromhex(
            "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082"
        )
    )
    write_hook()


def kimi_bin():
    return shutil.which("kimi") or "kimi"


def main_case(model):
    home = HOME / "main"
    home.mkdir()
    before = hooks_toml(lambda event: "python3 %s log" % HOOK)
    (home / "config.toml").write_text(before)
    term, ready = start([kimi_bin(), "--auto"], home)
    screen(term, "01-welcome")
    log("welcome %s" % ready)
    if not ready:
        term.close()
        return
    send_line(term, "HELLO-CASE")
    seen = term.wait_for("done-hello", 40)
    screen(term, "02-hello")
    log("hello %s" % seen)
    sampler = threading.Thread(target=poll, args=(home, 8, "wire/slow-samples.json"), daemon=True)
    sampler.start()
    send_line(term, "SLOW-WIRE")
    time.sleep(1.5)
    send_line(term, "WHILE-IT-WORKS")
    seen = term.wait_for("slow-done", 25)
    took = term.wait_for("took-while", 20)
    sampler.join(timeout=10)
    screen(term, "03-slow")
    log("slow %s while %s" % (seen, took))
    tool_sampler = threading.Thread(target=poll, args=(home, 8, "wire/tools-samples.json"), daemon=True)
    tool_sampler.start()
    send_line(term, "CASE-TOOLS")
    seen = term.wait_for("tools-done", 40)
    tool_sampler.join(timeout=10)
    screen(term, "04-tools")
    log(
        "tools %s out=%s note=%s"
        % (
            seen,
            (WORK / "out.txt").read_text() if (WORK / "out.txt").exists() else "missing",
            (WORK / "note.txt").read_text() if (WORK / "note.txt").exists() else "missing",
        )
    )
    send_line(term, "CASE-SLEEP")
    time.sleep(2)
    term.write(b"\x1b")
    time.sleep(1.5)
    screen(term, "05-esc-cmd")
    if "after-cmd" not in term.recent() and "Interrupted" not in term.recent():
        term.write(b"\x03")
        time.sleep(1)
    screen(term, "06-ctrlc-cmd")
    send_line(term, "AFTER-CMD")
    seen = term.wait_for("after-cmd-seen", 30)
    screen(term, "07-after-cmd")
    log("after cmd %s slept=%s" % (seen, (WORK / "slept.txt").exists()))
    send_line(term, "SLOW-STOP")
    time.sleep(2)
    term.write(b"\x1b")
    time.sleep(1.5)
    screen(term, "08-esc-turn")
    if "after-stop-seen" not in term.recent() and "Interrupted" not in term.recent():
        term.write(b"\x03")
        time.sleep(1)
    screen(term, "09-ctrlc-turn")
    send_line(term, "AFTER-STOP")
    seen = term.wait_for("after-stop-seen", 30)
    screen(term, "10-after-stop")
    log("after stop %s" % seen)
    send_line(term, "ERR-400")
    time.sleep(8)
    screen(term, "11-400")
    send_line(term, "CASE-IMAGE")
    seen = term.wait_for("image-case-done", 30)
    screen(term, "12-image")
    log("image %s" % seen)
    term.write(b"\x1b[200~HALF-LINE\x1b[201~")
    time.sleep(0.4)
    screen(term, "13-half")
    term.write(b"\x03")
    time.sleep(0.4)
    screen(term, "14-half-cleared")
    save("hooks/main.jsonl", hook_text(home))
    save("osc-main.txt", "\n".join(term.osc))
    copy_wires(home, "main")
    after = (home / "config.toml").read_text()
    save("config-after.toml", after)
    save("config-same.txt", "same" if after == before else "changed")
    names = sorted(p.name for p in home.iterdir())
    save("home-listing.txt", "\n".join(names))
    term.close()


def hook_case(name, mode):
    home = HOME / name
    home.mkdir()
    if mode == "missing":
        command = "no-such-kimi-hook"
    else:
        command = "python3 %s %s" % (HOOK, mode)
    text = hooks_toml(lambda event: command if event == "PreToolUse" else "python3 %s log" % HOOK)
    (home / "config.toml").write_text(text)
    term, ready = start([kimi_bin(), "--auto"], home)
    screen(term, "hook-%s-welcome" % name)
    if ready:
        send_line(term, "CASE-%s now" % name.upper())
        seen = term.wait_for("hook-case-done", 30)
        screen(term, "hook-%s" % name)
        log("%s ready=%s done=%s" % (name, ready, seen))
    marker = WORK / ("case-%s.txt" % name)
    save("hooks/%s-marker.txt" % name, marker.read_text() if marker.exists() else "file absent")
    save("hooks/%s.jsonl" % name, hook_text(home))
    copy_wires(home, name)
    term.close()


def limit_case():
    home = HOME / "limit"
    home.mkdir()
    term, ready = start(
        [kimi_bin(), "--auto"],
        home,
        {"KIMI_LOOP_MAX_ATTEMPTS_PER_STEP": "2"},
    )
    screen(term, "limit-welcome")
    if ready:
        send_line(term, "ERR-429")
        time.sleep(12)
        screen(term, "limit-429")
    save("hooks/limit.jsonl", hook_text(home))
    copy_wires(home, "limit")
    save("osc-limit.txt", "\n".join(term.osc))
    term.close()
    log("limit ready %s" % ready)


def agent_file_case():
    home = HOME / "agent"
    home.mkdir()
    agent = WORK / "walk-agent.md"
    agent.write_text(
        "---\nname: walk-agent\ndescription: Recorder\nhooks:\n  - event: SessionStart\n    command: python3 %s log\n---\nReply briefly.\n" % HOOK
    )
    term, ready = start([kimi_bin(), "--auto", "--agent-file", str(agent)], home)
    screen(term, "agent-welcome")
    if ready:
        send_line(term, "HELLO-CASE")
        term.wait_for("done-hello", 30)
        screen(term, "agent-hello")
    save("hooks/agent.jsonl", hook_text(home) or "empty")
    term.close()
    log("agent file ready %s hook-bytes %s" % (ready, len(hook_text(home))))


def main():
    prepare()
    model = Model()
    model.start()
    try:
        main_case(model)
        for name, mode in (("deny", "deny"), ("fail", "fail"), ("missing", "missing")):
            hook_case(name, mode)
        limit_case()
        agent_file_case()
    finally:
        with model.lock:
            rows = list(model.requests)
        save("model.jsonl", "".join(json.dumps(row) + "\n" for row in rows))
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
