#!/usr/bin/env python3
"""Second recording of mistral-vibe 3.2.10.

A plain PTY, no tmux. The scripted model sends the usage chunk
stream_options.include_usage asks for. Lines are a paste, then Enter on its own.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import re
import select
import shutil
import signal
import struct
import subprocess
import termios
import threading
import time
import fcntl
import pty

OUT = Path(os.environ["OUT"])
KEY = "local-fake-key"
SID = "11111111-1111-4111-8111-111111111111"
PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0"
    b"\x00\x00\x00\x03\x00\x01\x00\x05\xfe\xd4\n\x00\x00\x00\x00IEND\xaeB`\x82"
)
HOOK_TYPES = (
    "session_start",
    "session_end",
    "pre_agent",
    "post_agent",
    "pre_llm",
    "post_llm",
    "pre_tool",
    "post_tool",
    "notification",
)


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    run = OUT / "run"
    if run.exists():
        shutil.rmtree(run)
    run.mkdir()
    work = run / "work"
    home = run / "home"
    work.mkdir()
    (work / "hello.txt").write_text("hello-file\n", encoding="utf-8")
    (work / "dot.png").write_bytes(PNG)
    redacter = Redacter([str(run), str(OUT), str(Path.cwd()), os.environ.get("HOME", ""), "/home/runner"])
    notes: list[str] = []
    server = Model(work)
    port = server.start()
    notes.append("vibe " + sh(["vibe", "--version"]))
    notes.append("model http://127.0.0.1:%d/v1" % port)
    notes.append("session " + SID)
    try:
        save(OUT / "help.txt", sh(["vibe", "--help"]), redacter)
        base = model_env(port)
        ping = headless(work, fresh(home, "ping"), "[[PING]]", base, (), 70)
        save(OUT / "headless-ping.txt", ping, redacter)
        notes.append("headless ping " + ping.splitlines()[0])
        env_hooks = headless(
            work,
            fresh(home, "env-hooks"),
            "[[PING]]",
            {**base, "VIBE_HOOKS": json.dumps([{"name": "nope", "type": "session_start", "command": "true"}]), "HOOK_LOG": str(OUT / "hooks-env.jsonl")},
            (),
            70,
        )
        save(OUT / "headless-env-hooks.txt", env_hooks, redacter)
        notes.append("env hook lines %d" % count(OUT / "hooks-env.jsonl"))
        trust_home = fresh(home, "trust")
        write_model_note(trust_home)
        write_hooks(work / ".vibe" / "hooks.toml", OUT / "hooks-no-trust.jsonl", "allow")
        no_trust = headless(work, trust_home, "[[PING]]", {**base, "HOOK_LOG": str(OUT / "hooks-no-trust.jsonl")}, ("--model", "fake"), 70, trust=False)
        save(OUT / "headless-no-trust.txt", no_trust, redacter)
        notes.append("project hooks without --trust %d" % count(OUT / "hooks-no-trust.jsonl"))
        notes.append("trusted_folders without --trust %s" % (trust_home / "trusted_folders.toml").exists())
        shutil.rmtree(work / ".vibe", ignore_errors=True)
        for label, mode, strict in (
            ("deny", "deny", False),
            ("exit1", "exit", False),
            ("nonsense", "bad", False),
            ("exit1-strict", "exit", True),
        ):
            box = fresh(home, label)
            log = OUT / ("hooks-%s.jsonl" % label)
            write_hooks(box / "hooks.toml", log, mode, only=("pre_tool",), strict=strict)
            marker = work / ("ran-%s" % label)
            if marker.exists():
                marker.unlink()
            text = headless(
                work,
                box,
                "[[%s]] run the shell" % label.upper(),
                {**base, "HOOK_LOG": str(log), "RAN_FILE": str(marker)},
                ("--model", "fake"),
                100,
            )
            save(OUT / ("headless-%s.txt" % label), text, redacter)
            notes.append("%s exit-line %s hook-lines %d ran %s" % (label, text.splitlines()[0], count(log), marker.exists()))
        story(work, fresh(home, "story"), base, port, redacter, notes)
    finally:
        server.stop()
        save(OUT / "notes.txt", "\n".join(notes) + "\n", redacter)
        print("\n".join(notes), flush=True)


def story(work: Path, home: Path, base: dict, port: int, redacter: Redacter, notes: list[str]) -> None:
    log = OUT / "hooks-story.jsonl"
    write_hooks(home / "hooks.toml", log, "allow")
    env = env_for(home, {**base, "HOOK_LOG": str(log)})
    poll = Poll(home, OUT / "poll.txt", redacter)
    term = Term(
        ["vibe", "--trust", "--auto-approve", "--model", "fake", "--session-id", SID, "[[PING]]"],
        env,
        work,
    )
    try:
        found = term.wait_for(["pong", "Setup cancelled", "Missing MISTRAL_API_KEY", "Error:"], 70)
        term.wait_quiet(0.6, 8)
        screen(term, "ping", redacter)
        notes.append("welcome-or-setup %s" % ("yes" if "Setup cancelled" in term.recent() or "Let's get you started" in term.recent() or "Welcome to Mistral Vibe" in term.recent() else "no"))
        notes.append("ping screen %s" % found)
        notes.append("session folder matches %s" % str(SID in " ".join(p.name for p in (home / "logs" / "session" / "unified").glob("*")) if (home / "logs" / "session" / "unified").exists() else False))
        if found != "pong":
            notes.append("stopped before an answer")
            return
        send_line(term, "[[SECOND]]")
        screen(term, "second", redacter) if term.wait_for(["second-answer", "Error:"], 50) else screen(term, "second", redacter)
        poll.start()
        send_line(term, "[[TOOLS]]")
        term.wait_for(["tools-done", "Error:"], 90)
        term.wait_quiet(0.6, 8)
        poll.stop()
        screen(term, "tools", redacter)
        notes.append("hello.txt " + (work / "hello.txt").read_text(encoding="utf-8").strip())
        send_line(term, "[[THINK]]")
        term.wait_for(["think-answer", "Error:"], 50)
        screen(term, "think", redacter)
        send_line(term, "[[PICTURE]]")
        term.wait_for(["picture-done", "Error:"], 50)
        screen(term, "picture", redacter)
        send_line(term, "[[SLOW]]")
        time.sleep(1.2)
        send_line(term, "[[WHILE]]")
        term.wait_for(["while-answer", "SLOW-TAIL", "Error:"], 40)
        term.wait_quiet(0.6, 8)
        screen(term, "while", redacter)
        send_line(term, "[[STOP]]")
        time.sleep(1.2)
        term.write(b"\x1b")
        term.wait_for(["after-marker", "STOP-TAIL", "Error:", "interrupt"], 25)
        time.sleep(0.4)
        screen(term, "escape", redacter)
        send_line(term, "[[AFTER]]")
        term.wait_for(["after-answer", "Error:"], 40)
        screen(term, "after", redacter)
        send_line(term, "[[SHELL]]")
        time.sleep(1.5)
        term.write(b"\x03")
        time.sleep(1.0)
        screen(term, "ctrl-c", redacter)
        send_line(term, "[[AFTERSHELL]]")
        term.wait_for(["after-shell", "Error:"], 40)
        screen(term, "after-shell", redacter)
        send_line(term, "[[ERR400]]")
        term.wait_for(["400", "Bad Request", "Error:"], 40)
        screen(term, "400", redacter)
        send_line(term, "[[ERR429]]")
        term.wait_for(["429", "Rate limit", "Error:"], 40)
        screen(term, "429", redacter)
        half_line(term, redacter, notes)
        screen(term, "before-close", redacter)
    finally:
        poll.stop()
        term.close()
    notes.append("story hooks %d" % count(log))
    notes.append("picture bytes in store %s" % ("yes" if store_has(home, "PNG") or store_has(home, "image") else "no"))
    notes.append("thinking-line in store %s" % ("yes" if store_has(home, "thinking-line") else "no"))
    term = Term(["vibe", "--resume", SID, "--trust", "--auto-approve"], env, work)
    try:
        term.wait_for(["pong", "Session not found", "Error:"], 40)
        term.wait_quiet(0.8, 8)
        screen(term, "resume-open", redacter)
        send_line(term, "[[RESUME]]")
        term.wait_for(["resumed-answer", "Error:"], 50)
        screen(term, "resume", redacter)
        notes.append("resume saw pong %s" % ("yes" if "pong" in term.recent() else "no"))
    finally:
        term.close()
    copy_current(home, redacter)


def half_line(term: Term, redacter: Redacter, notes: list[str]) -> None:
    term.wait_quiet(0.5, 6)
    term.write(b"half-line")
    time.sleep(0.4)
    screen(term, "half", redacter)
    before = "half-line" in term.recent()
    term.write(b"\x15")
    time.sleep(0.4)
    screen(term, "half-cu", redacter)
    notes.append("ctrl-u cleared %s" % ("yes" if before and "half-line" not in term.recent().split("half")[-1] else "see screen-half-cu"))
    term.write(b"half-two")
    time.sleep(0.3)
    term.write(b"\x17")
    time.sleep(0.3)
    screen(term, "half-cw", redacter)
    term.write(b"half-three")
    time.sleep(0.3)
    term.write(b"\x1b")
    time.sleep(0.4)
    screen(term, "half-esc", redacter)


class Term:
    def __init__(self, argv: list[str], env: dict[str, str], cwd: Path) -> None:
        self.buf = bytearray()
        self.lock = threading.Lock()
        self.osc: list[str] = []
        self.bracketed = False
        self.replied = False
        master, slave = pty.openpty()
        fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))

        def preexec() -> None:
            os.setsid()
            try:
                fcntl.ioctl(0, termios.TIOCSCTTY, 0)
            except OSError:
                pass

        self.proc = subprocess.Popen(
            argv, stdin=slave, stdout=slave, stderr=slave, env=env, cwd=cwd, preexec_fn=preexec
        )
        os.close(slave)
        self.master = master
        self.thread = threading.Thread(target=self._read, daemon=True)
        self.thread.start()

    def _read(self) -> None:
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
            if b"\x1b[?2004h" in data:
                self.bracketed = True
            if b"\x1b[?2004l" in data:
                self.bracketed = False
            if not self.replied and b"\x1b]7501;?" in data:
                try:
                    os.write(self.master, b"\x1b]7501;?\x1b\\")
                    self.replied = True
                except OSError:
                    pass
            with self.lock:
                self.buf.extend(data)
                for match in re.finditer(br"\x1b\]7501;[^\x07\x1b]*(?:\x07|\x1b\\)", data):
                    text = match.group().decode("ascii", "replace")
                    if "7501;?" not in text:
                        self.osc.append(text)

    def write(self, data: bytes) -> None:
        os.write(self.master, data)

    def recent(self) -> str:
        with self.lock:
            data = bytes(self.buf[-200000:])
        return strip_ansi(data)

    def wait_for(self, needles: list[str], timeout: float) -> str | None:
        end = time.time() + timeout
        while time.time() < end:
            text = self.recent()
            for needle in needles:
                if needle in text:
                    return needle
            if self.proc.poll() is not None:
                return "exited"
            time.sleep(0.1)
        return None

    def wait_quiet(self, seconds: float, timeout: float) -> None:
        end = time.time() + timeout
        last = None
        since = None
        while time.time() < end:
            with self.lock:
                size = len(self.buf)
            if size == last:
                if since is None:
                    since = time.time()
                elif time.time() - since >= seconds:
                    return
            else:
                last = size
                since = None
            time.sleep(0.1)

    def close(self) -> None:
        try:
            os.close(self.master)
        except OSError:
            pass
        if self.proc.poll() is None:
            try:
                os.killpg(self.proc.pid, signal.SIGHUP)
            except OSError:
                self.proc.terminate()
        try:
            self.proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            try:
                os.killpg(self.proc.pid, signal.SIGKILL)
            except OSError:
                self.proc.kill()
            self.proc.wait(timeout=5)
        if self.osc:
            save(OUT / "osc.txt", "\n".join(self.osc) + "\n", Redacter([]))


def send_line(term: Term, text: str) -> None:
    raw = text.encode()
    if term.bracketed:
        term.write(b"\x1b[200~" + raw + b"\x1b[201~")
    else:
        term.write(raw)
    time.sleep(0.4)
    term.write(b"\r")


def strip_ansi(data: bytes) -> str:
    text = data.decode("utf-8", "replace")
    text = re.sub(r"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)", "", text)
    text = re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", "", text)
    return text


class Model:
    def __init__(self, work: Path) -> None:
        self.work = work
        self.httpd = None
        self.thread = None

    def start(self) -> int:
        outer = self

        class Handler(ThreadingHandler):
            def log_message(self, fmt: str, *args) -> None:
                return

            def do_GET(self) -> None:
                send_json(self, 200, {"object": "list", "data": [{"id": "fake-1", "object": "model"}]})

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length") or "0")
                raw = self.rfile.read(length) if length else b""
                try:
                    body = json.loads(raw.decode("utf-8"))
                except (UnicodeError, json.JSONDecodeError):
                    body = {}
                outer.handle(self, body)

        from http.server import ThreadingHTTPServer

        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        return port

    def stop(self) -> None:
        if self.httpd is not None:
            self.httpd.shutdown()

    def handle(self, request, body: dict) -> None:
        user = last_user(body)
        returns = tool_returns(body, user)
        record = {
            "t": round(time.time(), 3),
            "marker": marker_of(user),
            "returns": returns,
            "stream": body.get("stream"),
            "include_usage": (body.get("stream_options") or {}).get("include_usage"),
            "image": "image" in json.dumps(body.get("messages") or [])[-4000:],
            "last": user[-180:],
        }
        with (OUT / "model.jsonl").open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(record) + "\n")
        if "[[ERR400]]" in user:
            send_json(request, 400, {"error": {"message": "Bad request: the scripted model rejected this prompt.", "type": "invalid_request_error", "code": "bad_request"}})
            return
        if "[[ERR429]]" in user:
            send_json(
                request,
                429,
                {"error": {"message": "Rate limit reached. Try again in 17 seconds.", "type": "rate_limit_error", "code": "rate_limit"}, "retry_after": 17},
                {"Retry-After": "17"},
            )
            return
        payload = self.payload(user, returns)
        if body.get("stream") is False:
            send_json(request, 200, json.loads(plain(payload_text(payload))))
            return
        request.send_response(200)
        request.send_header("Content-Type", "text/event-stream")
        request.send_header("Cache-Control", "no-cache")
        request.end_headers()
        try:
            request.wfile.write(payload)
            request.wfile.flush()
        except OSError:
            pass

    def payload(self, user: str, returns: int) -> bytes:
        hello = str(self.work / "hello.txt")
        picture = str(self.work / "dot.png")
        if "[[TOOLS]]" in user:
            if returns == 0:
                return reply_tool("bash", {"command": "printf RAN_SHELL"})
            if returns == 1:
                return reply_tool("read_file", {"path": hello})
            if returns == 2:
                return reply_tool("edit", {"file_path": hello, "old_string": "hello-file", "new_string": "hello-edited"})
            return reply_text("tools-done")
        if "[[PICTURE]]" in user:
            if returns == 0:
                return reply_tool("read_file", {"path": picture})
            return reply_text("picture-done")
        if "[[SHELL]]" in user:
            if returns == 0:
                return reply_tool("bash", {"command": "sleep 8; echo SHELL_DONE"})
            return reply_text("shell-finished")
        if "[[DENY]]" in user or "[[EXIT1]]" in user or "[[NONSENSE]]" in user or "[[EXIT1-STRICT]]" in user:
            if returns == 0:
                return reply_tool("bash", {"command": "printf x > %s" % ran})
            return reply_text("tool-finished")
        if "[[SLOW]]" in user:
            return hold_text("SLOW-HEAD ", "SLOW-TAIL", 8)
        if "[[STOP]]" in user:
            return hold_text("STOP-HEAD ", "STOP-TAIL", 8)
        if "[[THINK]]" in user:
            return reply_text("think-answer", "thinking-line")
        if "[[PING]]" in user:
            return reply_text("pong", "thinking-line")
        if "[[SECOND]]" in user:
            return reply_text("second-answer")
        if "[[WHILE]]" in user:
            return reply_text("while-answer")
        if "[[AFTER]]" in user:
            return reply_text("after-answer")
        if "[[AFTERSHELL]]" in user:
            return reply_text("after-shell")
        if "[[RESUME]]" in user:
            return reply_text("resumed-answer")
        return reply_text("ok")


def payload_text(payload: bytes) -> str:
    return "ok"


def plain(content: str) -> bytes:
    return json.dumps(
        {
            "id": "chatcmpl-fake",
            "object": "chat.completion",
            "model": "fake-1",
            "choices": [{"index": 0, "message": {"role": "assistant", "content": content}, "finish_reason": "stop"}],
            "usage": usage(),
        }
    ).encode()


def usage() -> dict:
    return {"prompt_tokens": 12, "completion_tokens": 6, "total_tokens": 18}


def chunk(delta: dict | None, finish, with_usage: bool = False, empty: bool = False) -> bytes:
    body = {"id": "chatcmpl-fake", "object": "chat.completion.chunk", "model": "fake-1"}
    if empty:
        body["choices"] = []
        body["usage"] = usage()
    else:
        body["choices"] = [{"index": 0, "delta": delta or {}, "finish_reason": finish}]
        if with_usage:
            body["usage"] = usage()
    return ("data: " + json.dumps(body) + "\n\n").encode()


def finish_with_usage(reason: str) -> bytes:
    return chunk({}, reason) + chunk(None, None, empty=True) + b"data: [DONE]\n\n"


def reply_text(content: str, reasoning: str | None = None) -> bytes:
    head = chunk({"role": "assistant", "content": content}, None)
    if reasoning:
        head += chunk({"reasoning_content": reasoning}, None)
    return head + finish_with_usage("stop")


def reply_tool(name: str, arguments: dict) -> bytes:
    call = {
        "role": "assistant",
        "tool_calls": [
            {"index": 0, "id": "call_%s" % name, "type": "function", "function": {"name": name, "arguments": json.dumps(arguments)}}
        ],
    }
    return chunk(call, None) + finish_with_usage("tool_calls")


def hold_text(head: str, tail: str, seconds: float) -> bytes:
    # The first bytes go out at once; the tail waits, so a stop can land in between.
    return _Hold(chunk({"role": "assistant", "content": head}, None), chunk({"content": tail}, None) + finish_with_usage("stop"), seconds)


class _Hold(bytes):
    def __new__(cls, first: bytes, rest: bytes, seconds: float) -> "_Hold":
        obj = bytes.__new__(cls, first)
        obj.rest = rest
        obj.seconds = seconds
        return obj


# ThreadingHTTPServer writes bytes. A _Hold is still bytes (the head). The handler
# must notice it and sleep. Override handle to do that.
def _patch_handle() -> None:
    original = Model.handle

    def handle(self, request, body: dict) -> None:
        user = last_user(body)
        returns = tool_returns(body, user)
        record = {
            "t": round(time.time(), 3),
            "marker": marker_of(user),
            "returns": returns,
            "stream": body.get("stream"),
            "include_usage": (body.get("stream_options") or {}).get("include_usage"),
            "image": "image_url" in json.dumps(body) or '"type": "image"' in json.dumps(body),
            "last": user[-180:],
        }
        with (OUT / "model.jsonl").open("a", encoding="utf-8") as out:
            out.write(json.dumps(record) + "\n")
        if "[[ERR400]]" in user:
            send_json(request, 400, {"error": {"message": "Bad request: the scripted model rejected this prompt.", "type": "invalid_request_error"}})
            return
        if "[[ERR429]]" in user:
            send_json(
                request,
                429,
                {"error": {"message": "Rate limit reached. Try again in 17 seconds.", "type": "rate_limit_error"}, "retry_after": 17},
                {"Retry-After": "17"},
            )
            return
        payload = self.payload(user, returns)
        if not body.get("stream", True):
            send_json(request, 200, {"id": "chatcmpl-fake", "object": "chat.completion", "model": "fake-1", "choices": [{"index": 0, "message": {"role": "assistant", "content": "ok"}, "finish_reason": "stop"}], "usage": usage()})
            return
        request.send_response(200)
        request.send_header("Content-Type", "text/event-stream")
        request.send_header("Cache-Control", "no-cache")
        request.end_headers()
        try:
            if isinstance(payload, _Hold):
                request.wfile.write(bytes(payload))
                request.wfile.flush()
                time.sleep(payload.seconds)
                request.wfile.write(payload.rest)
            else:
                request.wfile.write(payload)
            request.wfile.flush()
        except OSError:
            pass

    Model.handle = handle


_patch_handle()


class ThreadingHandler:
    pass


def send_json(request, status: int, payload: dict, headers: dict | None = None) -> None:
    data = json.dumps(payload).encode()
    request.send_response(status)
    request.send_header("Content-Type", "application/json")
    request.send_header("Content-Length", str(len(data)))
    for key, value in (headers or {}).items():
        request.send_header(key, value)
    request.end_headers()
    request.wfile.write(data)


def last_user(body: dict) -> str:
    for message in reversed(body.get("messages") or []):
        if isinstance(message, dict) and message.get("role") == "user":
            return text_of(message.get("content"))
    return ""


def text_of(content) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(
            part if isinstance(part, str) else str(part.get("text") or "")
            for part in content
            if isinstance(part, (str, dict))
        )
    return ""


def marker_of(user: str) -> str | None:
    for name in ("ERR429", "ERR400", "EXIT1-STRICT", "NONSENSE", "EXIT1", "DENY", "AFTERSHELL", "SHELL", "PICTURE", "TOOLS", "SLOW", "STOP", "THINK", "WHILE", "AFTER", "RESUME", "SECOND", "PING"):
        if "[[%s]]" % name in user:
            return name
    return None


def tool_returns(body: dict, user: str) -> int:
    messages = body.get("messages") or []
    start = 0
    for index, message in enumerate(messages):
        if isinstance(message, dict) and message.get("role") == "user" and user and user[:40] in text_of(message.get("content")):
            start = index
    count = 0
    calls = 0
    for message in messages[start + 1 :]:
        if not isinstance(message, dict):
            continue
        if message.get("role") in ("tool", "function"):
            count += 1
        elif message.get("role") == "assistant" and message.get("tool_calls"):
            calls += 1
    return max(count, calls)


def model_env(port: int) -> dict[str, str]:
    provider = {
        "name": "fake",
        "api_base": "http://127.0.0.1:%d/v1" % port,
        "api_key_env_var": "VIBE_FAKE_KEY",
        "api_style": "openai",
        "backend": "generic",
        "emits_finish_reason": True,
    }
    model = {"name": "fake-1", "provider": "fake", "alias": "fake", "temperature": 0, "input_price": 0, "output_price": 0}
    return {
        "VIBE_ACTIVE_MODEL": "fake",
        "VIBE_ENABLE_TELEMETRY": "false",
        "VIBE_ENABLE_MODEL_CATALOG": "false",
        "VIBE_ENABLE_BUILTIN_MODELS": "false",
        "VIBE_PROVIDERS": json.dumps([provider]),
        "VIBE_MODELS": json.dumps([model]),
        "VIBE_FAKE_KEY": KEY,
        "VIBE_EXPERIMENTAL_SHARED_APP_SERVER": "false",
    }


def env_for(home: Path, extra: dict[str, str]) -> dict[str, str]:
    env = os.environ.copy()
    env.update(extra)
    env["VIBE_HOME"] = str(home)
    env["TERM"] = "xterm-256color"
    env["LANG"] = "C.UTF-8"
    env.pop("CI", None)
    env.pop("GITHUB_ACTIONS", None)
    return env


def headless(work, home, prompt, extra, args, timeout, trust=True) -> str:
    argv = ["vibe", *(("--trust",) if trust else ()), "--auto-approve", *args, "--prompt", prompt, "--output", "text"]
    try:
        done = subprocess.run(argv, cwd=work, env=env_for(home, extra), capture_output=True, text=True, timeout=timeout)
        return "exit %s\n--- stdout ---\n%s\n--- stderr ---\n%s\n" % (done.returncode, done.stdout[-3000:], done.stderr[-3000:])
    except subprocess.TimeoutExpired as error:
        out = error.stdout or ""
        err = error.stderr or ""
        if isinstance(out, bytes):
            out = out.decode("utf-8", "replace")
        if isinstance(err, bytes):
            err = err.decode("utf-8", "replace")
        return "timeout\n--- stdout ---\n%s\n--- stderr ---\n%s\n" % (out[-3000:], err[-3000:])


def write_hooks(path: Path, log: Path, mode: str, only: tuple[str, ...] | None = None, strict: bool = False) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    logger = OUT / "hooklog.py"
    if not logger.exists():
        logger.write_text(HOOK_LOGGER, encoding="utf-8")
    lines = []
    for name in only or HOOK_TYPES:
        command = "python3 %s %s %s" % (logger, name, mode)
        lines += ["[[hooks]]", 'name = "log_%s"' % name, 'type = "%s"' % name, "command = %s" % json.dumps(command)]
        if strict:
            lines.append("strict = true")
        lines.append("")
    path.write_text("\n".join(lines), encoding="utf-8")


def write_model_note(home: Path) -> None:
    home.mkdir(parents=True, exist_ok=True)


HOOK_LOGGER = """import json, os, sys, time
name, mode = sys.argv[1], sys.argv[2]
raw = sys.stdin.read()
path = os.environ.get("HOOK_LOG")
if path:
    with open(path, "a", encoding="utf-8") as handle:
        handle.write(json.dumps({"t": time.time(), "hook": name, "mode": mode, "stdin": raw}) + "\\n")
if mode == "deny":
    print(json.dumps({"decision": "deny", "reason": "refused-by-probe"}))
elif mode == "bad":
    print("not-json")
elif mode == "exit":
    raise SystemExit(1)
"""


def fresh(root: Path, name: str) -> Path:
    path = root / name
    if path.exists():
        shutil.rmtree(path)
    path.mkdir(parents=True)
    return path


def sh(argv: list[str]) -> str:
    done = subprocess.run(argv, capture_output=True, text=True)
    return (done.stdout or done.stderr).strip()


def count(path: Path) -> int:
    if not path.exists():
        return 0
    return len(path.read_text(encoding="utf-8", errors="replace").splitlines())


def screen(term: Term, name: str, redacter: Redacter) -> None:
    lines = term.recent().splitlines()
    save(OUT / ("screen-%s.txt" % name), "\n".join(lines[-60:]) + "\n", redacter)


def save(path: Path, text: str, redacter: Redacter) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(redacter.text(text), encoding="utf-8")


def store_has(home: Path, needle: str) -> bool:
    root = home / "logs" / "session"
    if not root.exists():
        return False
    for path in root.rglob("*"):
        if not path.is_file() or path.stat().st_size > 400_000 or path.suffix not in {".json", ".jsonl", ".txt", ".log"}:
            continue
        try:
            if needle in path.read_text(encoding="utf-8", errors="ignore"):
                return True
        except OSError:
            continue
    return False


def copy_current(home: Path, redacter: Redacter) -> None:
    found = list(home.rglob("CURRENT"))
    if not found:
        return
    save(OUT / "store-current.json", found[-1].read_text(encoding="utf-8"), redacter)


class Poll:
    def __init__(self, home: Path, dest: Path, redacter: Redacter) -> None:
        self.home = home
        self.dest = dest
        self.redacter = redacter
        self.stop_at = threading.Event()
        self.thread = threading.Thread(target=self.run, daemon=True)
        self.seen: dict[str, int] = {}

    def start(self) -> None:
        self.dest.write_text("", encoding="utf-8")
        self.thread.start()

    def stop(self) -> None:
        self.stop_at.set()
        if self.thread.is_alive():
            self.thread.join(timeout=2)

    def run(self) -> None:
        started = time.time()
        while not self.stop_at.is_set():
            lines = []
            now = round(time.time() - started, 3)
            if self.home.exists():
                for path in self.home.rglob("*"):
                    if not path.is_file():
                        continue
                    if "journal" not in path.parts and path.name not in {"CURRENT", "meta.json"}:
                        continue
                    size = path.stat().st_size
                    key = str(path.relative_to(self.home))
                    if self.seen.get(key) != size:
                        self.seen[key] = size
                        lines.append("t=%s %s %s" % (now, key, size))
            if lines:
                with self.dest.open("a", encoding="utf-8") as handle:
                    handle.write(self.redacter.text("\n".join(lines) + "\n"))
            self.stop_at.wait(0.2)


class Redacter:
    def __init__(self, paths: list[str]) -> None:
        self.paths = [item for item in paths if item]

    def text(self, text: str) -> str:
        for item in self.paths:
            text = text.replace(item, "$RUN")
        return text


from http.server import BaseHTTPRequestHandler

ThreadingHandler = BaseHTTPRequestHandler

if __name__ == "__main__":
    main()
