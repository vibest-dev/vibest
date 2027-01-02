#!/usr/bin/env python3
"""Run published Qwen Code in a PTY against a scripted model and keep notes."""

import json
import os
import pty
import re
import select
import signal
import socket
import subprocess
import sys
import termios
import threading
import time
import uuid
import fcntl
import struct
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

OUT = Path("walk-out").resolve()
RUN = Path("/tmp/qwen-walk")
SID = str(uuid.uuid4())
REDACTIONS = []


def redact(text):
    out = str(text)
    for src, dst in REDACTIONS:
        out = out.replace(src, dst)
    return out


def shrink(value, limit=180):
    if isinstance(value, str):
        if len(value) > limit:
            return value[:limit] + "...<%d chars>" % len(value)
        return value
    if isinstance(value, list):
        head = [shrink(item, limit) for item in value[:6]]
        if len(value) > 6:
            head.append("...<%d items>" % len(value))
        return head
    if isinstance(value, dict):
        return {str(key): shrink(item, limit) for key, item in value.items()}
    return value


def hook_main():
    raw = sys.stdin.read()
    who = os.environ.get("HOOK_WHO", "?")
    log_path = os.environ.get("HOOK_LOG", "")
    sample_dir = os.environ.get("HOOK_SAMPLE_DIR", "")
    try:
        obj = json.loads(raw) if raw.strip() else {}
    except json.JSONDecodeError:
        obj = {"_raw": raw[:400]}
    event = "?"
    if isinstance(obj, dict):
        for key in ("hook_event_name", "hookEventName", "event_name", "event"):
            if obj.get(key):
                event = str(obj.get(key))
                break
    line = json.dumps(
        {
            "t": time.time(),
            "who": who,
            "event": event,
            "keys": sorted(obj.keys()) if isinstance(obj, dict) else [],
            "body": shrink(obj, 160),
        },
        ensure_ascii=False,
    )
    if log_path:
        os.makedirs(os.path.dirname(log_path) or ".", exist_ok=True)
        with open(log_path, "a", encoding="utf-8") as handle:
            fcntl.flock(handle, fcntl.LOCK_EX)
            handle.write(line + "\n")
            fcntl.flock(handle, fcntl.LOCK_UN)
    if sample_dir and isinstance(obj, dict):
        os.makedirs(sample_dir, exist_ok=True)
        sample = Path(sample_dir) / ("%s-%s.json" % (who, event.replace("/", "-")))
        if not sample.exists():
            sample.write_text(json.dumps(shrink(obj, 400), indent=2), encoding="utf-8")
    pre = event in ("PreToolUse", "PermissionRequest", "?")
    if who == "decide" and "RAN_DENY" in raw and pre:
        sys.stdout.write(
            json.dumps(
                {
                    "hookSpecificOutput": {
                        "hookEventName": event if event != "?" else "PreToolUse",
                        "permissionDecision": "deny",
                        "permissionDecisionReason": "refused by hook",
                    }
                }
            )
        )
        return
    if event not in ("PreToolUse", "?"):
        return
    if "RAN_EXIT2" in raw:
        sys.exit(2)
    if who == "decide" and "RAN_FAIL" in raw:
        sys.exit(1)
    if who == "block" and "RAN_BLOCK" in raw:
        sys.exit(1)


class State:
    def __init__(self):
        self.lock = threading.Lock()
        self.requests = []
        self.holding = ""
        self.release_slow = False
        self.release_stop = False
        self.release_hold = False
        self.seen = []
        self.tool_names = []
        self.call = 0

    def add(self, item):
        with self.lock:
            self.requests.append(item)
            self.seen.append(item.get("decision", ""))

    def count(self):
        with self.lock:
            return len(self.requests)


STATE = State()


def text_of(message):
    if not isinstance(message, dict):
        return ""
    content = message.get("content")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for part in content:
            if isinstance(part, str):
                parts.append(part)
            elif isinstance(part, dict):
                parts.append(str(part.get("text") or part.get("content") or ""))
        return "\n".join(parts)
    if content is None:
        return ""
    return str(content)


def tool_returns(messages):
    count = 0
    for message in messages:
        if isinstance(message, dict) and message.get("role") in ("tool", "function"):
            count += 1
    return count


def last_user(messages):
    for message in reversed(messages):
        if isinstance(message, dict) and message.get("role") == "user":
            return text_of(message)
    return ""


def cue_of(messages):
    lines = [line.strip() for line in last_user(messages).splitlines() if line.strip()]
    for line in reversed(lines):
        if "QWEN_MARK_" in line or "WHILE_WORKING" in line:
            return line
    return lines[-1] if lines else ""


def returns_since_user(messages):
    last = -1
    for index, message in enumerate(messages):
        if isinstance(message, dict) and message.get("role") == "user":
            last = index
    count = 0
    for message in messages[last + 1 :]:
        if isinstance(message, dict) and message.get("role") in ("tool", "function"):
            count += 1
    return count


def sse_chunk(delta, finish, usage=False):
    body = {
        "id": "x",
        "object": "chat.completion.chunk",
        "created": 1,
        "model": "fake-model",
        "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
    }
    if usage:
        body["usage"] = {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}
    return ("data: " + json.dumps(body) + "\n\n").encode()


def reply_text(content, reasoning=None):
    delta = {"role": "assistant", "content": content}
    if reasoning:
        delta["reasoning_content"] = reasoning
    return (
        sse_chunk(delta, None)
        + sse_chunk({}, "stop", True)
        + b"data: [DONE]\n\n"
    )


def reply_tool(name, arguments):
    STATE.call += 1
    delta = {
        "role": "assistant",
        "tool_calls": [
            {
                "index": 0,
                "id": "call_%d" % STATE.call,
                "type": "function",
                "function": {"name": name, "arguments": json.dumps(arguments)},
            }
        ],
    }
    return sse_chunk(delta, None) + sse_chunk({}, "tool_calls", True) + b"data: [DONE]\n\n"


def plain_completion(content):
    return json.dumps(
        {
            "id": "x",
            "object": "chat.completion",
            "choices": [
                {
                    "index": 0,
                    "message": {"role": "assistant", "content": content},
                    "finish_reason": "stop",
                }
            ],
            "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
        }
    ).encode()


def decide(body, work):
    messages = body.get("messages") if isinstance(body.get("messages"), list) else []
    user = cue_of(messages)
    returns = returns_since_user(messages)
    if "QWEN_MARK_AFTER_NONE" in user:
        return "after-none", reply_text("QWEN_MARK_AFTER_NONE")
    if "QWEN_MARK_AFTER_MID" in user:
        return "after-mid", reply_text("QWEN_MARK_AFTER_MID")
    if "QWEN_MARK_AFTER_SHELL" in user:
        return "after-shell", reply_text("QWEN_MARK_AFTER_SHELL")
    if "QWEN_MARK_SHELL" in user:
        if returns == 0:
            return "shell-hold", reply_tool(
                "run_shell_command",
                {"command": "sleep 8 # intentional-sleep: hold so cancel can be tested"},
            )
        return "shell-done", reply_text("QWEN_MARK_SHELL_DONE")
    note = work / "note.txt"
    picture = work / "dot.png"
    if "QWEN_MARK_TOOLS" in user:
        if returns == 0:
            return "tool-shell", reply_tool("run_shell_command", {"command": "printf RAN_SHELL"})
        if returns == 1:
            return "tool-read", reply_tool("read_file", {"file_path": str(note)})
        if returns == 2:
            return "tool-edit", reply_tool(
                "edit",
                {"file_path": str(note), "old_string": "hello", "new_string": "EDITED"},
            )
        return "tools-done", reply_text("QWEN_MARK_TOOLS_DONE")
    if "QWEN_MARK_PICTURE" in user:
        if returns == 0:
            return "tool-picture", reply_tool("read_file", {"file_path": str(picture)})
        return "picture-done", reply_text("QWEN_MARK_PICTURE_DONE")
    if "QWEN_MARK_DENY" in user:
        if returns == 0:
            return "tool-deny", reply_tool("run_shell_command", {"command": "printf RAN_DENY"})
        return "deny-done", reply_text("QWEN_MARK_DENY_DONE")
    if "QWEN_MARK_FAIL" in user:
        if returns == 0:
            return "tool-fail", reply_tool("run_shell_command", {"command": "printf RAN_FAIL"})
        return "fail-done", reply_text("QWEN_MARK_FAIL_DONE")
    if "QWEN_MARK_BLOCK" in user:
        if returns == 0:
            return "tool-block", reply_tool("run_shell_command", {"command": "printf RAN_BLOCK"})
        return "block-done", reply_text("QWEN_MARK_BLOCK_DONE")
    if "QWEN_MARK_EXIT2" in user:
        if returns == 0:
            return "tool-exit2", reply_tool("run_shell_command", {"command": "printf RAN_EXIT2"})
        return "exit2-done", reply_text("QWEN_MARK_EXIT2_DONE")
    if "QWEN_MARK_READY" in user and returns == 0:
        return "ready", reply_text("QWEN_MARK_READY")
    if "QWEN_MARK_THINK" in user:
        return "think", reply_text("QWEN_MARK_THINK", "pondering-marker")
    if "QWEN_MARK_SECOND" in user:
        return "second", reply_text("QWEN_MARK_SECOND")
    if "QWEN_MARK_AFTER" in user:
        return "after", reply_text("QWEN_MARK_AFTER")
    if "QWEN_MARK_RESUMED" in user:
        return "resumed", reply_text("QWEN_MARK_RESUMED")
    if "WHILE_WORKING" in user:
        return "while", reply_text("QWEN_MARK_WHILE")
    return "ok", reply_text("ok")


def hold_then(handler, first, rest, flag_name, label):
    STATE.holding = label
    try:
        handler.wfile.write(first)
        handler.wfile.flush()
        deadline = time.time() + (20 if label == "stop" else 8)
        while time.time() < deadline:
            if flag_name == "slow" and STATE.release_slow:
                break
            if flag_name == "stop" and STATE.release_stop:
                break
            time.sleep(0.1)
        handler.wfile.write(rest)
        handler.wfile.flush()
    except (BrokenPipeError, ConnectionResetError, OSError):
        STATE.add({"decision": label + "-aborted"})
    finally:
        STATE.holding = ""


def open_stream(handler):
    handler.send_response(200)
    handler.send_header("Content-Type", "text/event-stream")
    handler.send_header("Cache-Control", "no-cache")
    handler.send_header("Connection", "close")
    handler.end_headers()


def client_closed(conn):
    try:
        conn.setblocking(False)
        try:
            data = conn.recv(1, socket.MSG_PEEK)
        except BlockingIOError:
            return False
        except OSError:
            return True
        return data == b""
    finally:
        try:
            conn.setblocking(True)
        except OSError:
            return True


def hold_open(handler, label, first=b"", seconds=12):
    STATE.holding = label
    outcome = "timeout"
    try:
        if first:
            handler.wfile.write(first)
            handler.wfile.flush()
        deadline = time.time() + seconds
        while time.time() < deadline:
            if client_closed(handler.connection):
                outcome = "aborted"
                break
            if STATE.release_hold:
                outcome = "released"
                break
            time.sleep(0.05)
    except (BrokenPipeError, ConnectionResetError, OSError):
        outcome = "aborted"
    finally:
        STATE.holding = ""
    STATE.add({"decision": "%s-%s" % (label, outcome)})
    return outcome


class Handler(BaseHTTPRequestHandler):
    work = Path(".")

    def log_message(self, fmt, *args):
        return

    def _json(self, code, payload, extra_headers=None):
        raw = payload if isinstance(payload, bytes) else json.dumps(payload).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("Connection", "close")
        for key, value in extra_headers or []:
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self):
        STATE.add({"method": "GET", "path": self.path, "decision": "get"})
        if self.path.rstrip("/").endswith("/models"):
            self._json(200, {"object": "list", "data": [{"id": "fake-model", "object": "model"}]})
            return
        self._json(404, {"error": {"message": "no such path"}})

    def do_POST(self):
        length = int(self.headers.get("Content-Length") or "0")
        raw = self.rfile.read(length) if length else b""
        try:
            body = json.loads(raw.decode("utf-8") or "{}")
        except json.JSONDecodeError:
            body = {}
        messages = body.get("messages") if isinstance(body.get("messages"), list) else []
        user = cue_of(messages)
        tools = body.get("tools") if isinstance(body.get("tools"), list) else []
        names = []
        for tool in tools:
            function = tool.get("function") if isinstance(tool, dict) else None
            if isinstance(function, dict) and function.get("name"):
                names.append(function["name"])
            elif isinstance(tool, dict) and tool.get("name"):
                names.append(tool["name"])
        if names and not STATE.tool_names:
            STATE.tool_names = names
        record = {
            "method": "POST",
            "path": self.path,
            "stream": body.get("stream") is True,
            "model": body.get("model"),
            "last": user,
            "tool_returns": tool_returns(messages),
            "tool_count": len(names),
        }
        since = returns_since_user(messages)
        if "QWEN_MARK_AFTER_" not in user and since == 0 and "QWEN_MARK_NONE" in user:
            record["decision"] = "none"
            STATE.add(record)
            open_stream(self)
            hold_open(self, "none")
            return
        if "QWEN_MARK_AFTER_" not in user and since == 0 and "QWEN_MARK_MID" in user:
            record["decision"] = "mid"
            STATE.add(record)
            open_stream(self)
            hold_open(self, "mid", sse_chunk({"role": "assistant", "content": "Hel"}, None))
            return
        if body.get("stream") is not True:
            record["decision"] = "side"
            STATE.add(record)
            self._json(200, json.loads(plain_completion('{"selected_memories":[]}')))
            return
        if "QWEN_MARK_ERR400" in user:
            record["decision"] = "http-400"
            STATE.add(record)
            self._json(400, {"error": {"message": "bad request from the scripted model", "type": "invalid_request_error", "code": "invalid_request"}})
            return
        if "QWEN_MARK_LIMIT" in user:
            record["decision"] = "http-429"
            STATE.add(record)
            self._json(
                429,
                {"error": {"message": "quota has been exhausted and will reset at 2030-01-01T00:00:00Z", "type": "insufficient_quota", "code": "insufficient_quota"}},
                [("Retry-After", "120")],
            )
            return
        if "QWEN_MARK_SLOW" in user and returns_since_user(messages) == 0:
            record["decision"] = "slow"
            STATE.add(record)
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "close")
            self.end_headers()
            hold_then(self, sse_chunk({"role": "assistant", "content": ""}, None), reply_text("QWEN_MARK_SLOW_DONE"), "slow", "slow")
            return
        if "QWEN_MARK_STOP" in user and returns_since_user(messages) == 0:
            record["decision"] = "stop"
            STATE.add(record)
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "close")
            self.end_headers()
            hold_then(self, sse_chunk({"role": "assistant", "content": ""}, None), reply_text("QWEN_MARK_STOP_DONE"), "stop", "stop")
            return
        decision, payload = decide(body, self.work)
        record["decision"] = decision
        STATE.add(record)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Connection", "close")
        self.end_headers()
        try:
            self.wfile.write(payload)
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass


def strip_ansi(data):
    text = data.decode("utf-8", "replace")
    text = re.sub(r"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)", "", text)
    text = re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", "", text)
    text = re.sub(r"\x1b\]", "", text)
    return text


class Term:
    def __init__(self, argv, env, cwd):
        self.argv = argv
        self.buf = bytearray()
        self.lock = threading.Lock()
        self.osc = []
        master, slave = pty.openpty()
        fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))
        def preexec():
            os.setsid()
            try:
                fcntl.ioctl(0, termios.TIOCSCTTY, 0)
            except OSError:
                pass
        self.proc = subprocess.Popen(
            argv,
            stdin=slave,
            stdout=slave,
            stderr=slave,
            env=env,
            cwd=cwd,
            preexec_fn=preexec,
            start_new_session=False,
        )
        os.close(slave)
        self.master = master
        self.alive = True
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
        self.alive = False

    def write(self, data):
        os.write(self.master, data)

    def recent(self):
        with self.lock:
            data = bytes(self.buf[-180000:])
        return strip_ansi(data)

    def mark(self):
        with self.lock:
            return len(self.buf)

    def wait_for(self, needles, timeout, start=0):
        end = time.time() + timeout
        while time.time() < end:
            with self.lock:
                data = bytes(self.buf[start:])
            text = strip_ansi(data)
            for needle in needles:
                if needle in text:
                    return needle
            if self.proc.poll() is not None:
                return "exited"
            time.sleep(0.1)
        return None

    def wait_quiet(self, seconds, timeout):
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
                    return True
            else:
                last = size
                since = None
            time.sleep(0.1)
        return False

    def close(self):
        try:
            os.close(self.master)
        except OSError:
            pass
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
            self.proc.wait(timeout=5)


def save_text(path, text):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(redact(text), encoding="utf-8")


def screen(term, name):
    lines = term.recent().splitlines()
    save_text(OUT / "screens" / ("%s.txt" % name), "\n".join(lines[-80:]))


def chat_files(home):
    return [path for path in home.rglob("*.jsonl") if path.is_file() and "node_modules" not in path.parts]


def chat_stats(home):
    rows = []
    for path in chat_files(home):
        data = path.read_bytes()
        types = []
        for line in data.splitlines()[-6:]:
            try:
                obj = json.loads(line)
            except json.JSONDecodeError:
                types.append("?")
                continue
            types.append(str(obj.get("type") or obj.get("kind") or "?"))
        rows.append({"file": redact(str(path)), "bytes": len(data), "lines": data.count(b"\n") + (0 if data.endswith(b"\n") or not data else 1), "tail": types})
    return rows


def poll_chats(home, label, seconds):
    path = OUT / "polls" / ("%s.log" % label)
    path.parent.mkdir(parents=True, exist_ok=True)
    end = time.time() + seconds
    with path.open("a", encoding="utf-8") as handle:
        while time.time() < end:
            handle.write(json.dumps({"t": round(time.time(), 3), "holding": STATE.holding, "stats": chat_stats(home)}) + "\n")
            handle.flush()
            time.sleep(0.2)


def index_chats(home, name):
    lines = []
    for path in chat_files(home):
        lines.append("FILE " + redact(str(path)))
        for number, line in enumerate(path.read_text(encoding="utf-8", errors="replace").splitlines()):
            try:
                obj = json.loads(line)
            except json.JSONDecodeError:
                lines.append("%d not-json %d" % (number, len(line)))
                continue
            lines.append(
                "%d type=%s subtype=%s keys=%s"
                % (number, obj.get("type"), obj.get("subtype"), ",".join(sorted(obj.keys())))
            )
    save_text(OUT / ("%s.txt" % name), "\n".join(lines))


def file_list(root):
    rows = []
    if not root.exists():
        return rows
    for path in sorted(root.rglob("*")):
        if path.is_file():
            rows.append("%s %d" % (redact(str(path.relative_to(root))), path.stat().st_size))
    return rows


def merge_hooks(*parts):
    merged = {}
    for part in parts:
        for event, groups in part.items():
            merged.setdefault(event, []).extend(groups)
    return merged


def hook_block(who, command, on_failure=None):
    events = [
        "SessionStart",
        "SessionEnd",
        "UserPromptSubmit",
        "PreToolUse",
        "PostToolUse",
        "PermissionRequest",
        "Stop",
        "StopFailure",
    ]
    blocks = {}
    for event in events:
        hook = {"type": "command", "command": command, "name": who + "-" + event, "timeout": 20}
        if on_failure and event == "PreToolUse":
            hook["onFailure"] = on_failure
        blocks[event] = [{"matcher": "*", "sequential": True, "hooks": [hook]}]
    return blocks


def write_settings(path, hooks, base_url):
    body = {
        "$version": 4,
        "security": {"auth": {"selectedType": "openai"}, "folderTrust": {"enabled": False}},
        "model": {"name": "fake-model", "generationConfig": {"maxRetries": 0, "retryInitialDelayMs": 200}},
        "modelProviders": {
            "openai": [
                {
                    "id": "fake-model",
                    "name": "fake-model",
                    "baseUrl": base_url,
                    "envKey": "OPENAI_API_KEY",
                    "generationConfig": {"maxRetries": 0, "retryInitialDelayMs": 200},
                }
            ]
        },
        "general": {"enableAutoUpdate": False, "showSessionRecap": False, "chatRecording": True},
        "ui": {"enableFollowupSuggestions": False},
        "memory": {"enableManagedAutoMemory": False, "enableManagedAutoDream": False},
        "experimental": {"mods": False},
        "hooks": hooks,
    }
    if not hooks:
        body.pop("hooks")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(body, indent=2), encoding="utf-8")


def env_for(home, base_url, system_path):
    env = {
        "PATH": os.environ.get("PATH", ""),
        "HOME": str(home),
        "TERM": "xterm-256color",
        "LANG": "C.UTF-8",
        "OPENAI_API_KEY": "fake-key",
        "OPENAI_BASE_URL": base_url,
        "OPENAI_MODEL": "fake-model",
        "QWEN_CODE_SYSTEM_SETTINGS_PATH": str(system_path),
        "QWEN_CODE_SKIP_UPDATE_CHECK_ONCE": "true",
        "QWEN_CODE_MODELS_DEV_REFRESH": "off",
        "QWEN_CODE_DISABLE_CRON": "1",
        "QWEN_SANDBOX": "false",
        "QWEN_CODE_LANG": "en",
        "NO_PROXY": "localhost,127.0.0.1",
        "no_proxy": "localhost,127.0.0.1",
    }
    return env


def run_capture(argv, env, cwd, timeout):
    try:
        done = subprocess.run(argv, env=env, cwd=cwd, capture_output=True, timeout=timeout, text=True)
        return "exit %s\n%s\n%s" % (done.returncode, done.stdout[-4000:], done.stderr[-4000:])
    except subprocess.TimeoutExpired as error:
        out = error.stdout or b""
        err = error.stderr or b""
        if isinstance(out, bytes):
            out = out.decode("utf-8", "replace")
        if isinstance(err, bytes):
            err = err.decode("utf-8", "replace")
        return "timeout\n%s\n%s" % (out[-4000:], err[-4000:])


def send_line(term, text):
    term.write(text.encode() + b"\r")


def wait_marker(term, markers, timeout, start=0):
    if isinstance(markers, str):
        markers = [markers]
    found = term.wait_for(markers, timeout, start)
    term.wait_quiet(0.8, 6)
    return found


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    if RUN.exists():
        subprocess.run(["rm", "-rf", str(RUN)], check=True)
    RUN.mkdir(parents=True)
    REDACTIONS.extend(
        [
            (str(RUN), "$RUN"),
            (str(OUT.resolve()), "$OUT"),
            (str(Path.cwd()), "$REPO"),
            (os.environ.get("HOME", ""), "$HOSTHOME"),
            ("/home/runner", "$RUNNER"),
        ]
    )
    qwen = subprocess.run(["bash", "-lc", "command -v qwen"], capture_output=True, text=True).stdout.strip()
    if not qwen:
        save_text(OUT / "observed.txt", "qwen is not on PATH")
        return 1
    version_home = RUN / "version-home"
    version_home.mkdir()
    version = run_capture(
        [qwen, "--version"],
        {"PATH": os.environ.get("PATH", ""), "HOME": str(version_home), "TERM": "xterm-256color", "LANG": "C.UTF-8"},
        version_home,
        30,
    )
    save_text(OUT / "version.txt", version)
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    port = server.server_address[1]
    base_url = "http://127.0.0.1:%d/v1" % port
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    script = str(Path(__file__).resolve())
    notes = []
    notes.append("qwen " + qwen)
    notes.append("version " + version.splitlines()[0] if version else "version ?")
    notes.append("base " + base_url)
    notes.append("session " + SID)

    def hook_cmd(who):
        return "HOOK_WHO=%s HOOK_LOG=%s HOOK_SAMPLE_DIR=%s %s %s --hook" % (
            who,
            OUT / "hooks.log",
            OUT / "hook-samples",
            sys.executable,
            script,
        )

    # Probes that must not start a turn. Each is killed if it stays up.
    probe_home = RUN / "probe-home"
    probe_home.mkdir()
    system = RUN / "system.json"
    probe_system = RUN / "probe-system.json"
    write_settings(probe_system, {}, base_url)
    probe_env = env_for(probe_home, base_url, probe_system)
    write_settings(system, merge_hooks(hook_block("decide", hook_cmd("decide")), hook_block("block", hook_cmd("block"), on_failure="block")), base_url)
    Handler.work = probe_home
    for args in (
        ["--help"],
        ["models"],
        ["models", "list"],
        ["model"],
        ["--list-models"],
    ):
        before = STATE.count()
        text = run_capture([qwen, *args], probe_env, probe_home, 12)
        save_text(OUT / "probes" / (" ".join(args).replace(" ", "_") + ".txt"), text)
        notes.append("probe %s requests %d -> %s" % (" ".join(args), STATE.count() - before, text.splitlines()[0] if text else ""))

    attempt = {"n": 0}
    global_sid = {"id": SID}

    def launch(home, work, extra, prompt, session_flag, settle_only=False):
        attempt["n"] += 1
        work.mkdir(parents=True, exist_ok=True)
        note = work / "note.txt"
        if not note.exists():
            note.write_text("hello\n", encoding="utf-8")
        png = bytes.fromhex(
            "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082"
        )
        (work / "dot.png").write_bytes(png)
        Handler.work = work
        argv = [qwen, *session_flag, "--approval-mode", "yolo", *extra]
        if prompt:
            argv[1:1] = ["-i", prompt]
        save_text(OUT / "argv" / ("attempt-%d.txt" % attempt["n"]), " ".join(argv))
        before_n = STATE.count()
        term = Term(argv, env_for(home, base_url, system), work)
        found = None
        end = time.time() + (45 if settle_only else 90)
        while time.time() < end:
            text = term.recent()
            if "Do you trust this folder?" in text:
                found = "Do you trust this folder?"
                break
            if not settle_only and "Sign in" in text and "QWEN_MARK_READY" not in text:
                found = "Sign in"
                break
            with STATE.lock:
                fresh = list(STATE.requests[before_n:])
            if any(item.get("decision") == "ready" for item in fresh):
                found = "QWEN_MARK_READY"
                break
            if term.proc.poll() is not None:
                found = "exited"
                break
            if settle_only and ("Type your message" in text or "QWEN_MARK_READY" in text):
                found = "settled"
                break
            time.sleep(0.15)
        term.wait_quiet(1.2, 12)
        screen(term, "attempt-%d" % attempt["n"])
        notes.append("attempt %d found %s extra %s" % (attempt["n"], found, " ".join(extra)))
        return term, found

    home = RUN / "home"
    work = RUN / "work"
    home.mkdir()
    user_settings = home / ".qwen" / "settings.json"
    user_settings.parent.mkdir(parents=True, exist_ok=True)
    user_settings.write_text(
        json.dumps({"$version": 4, "hooks": hook_block("user", hook_cmd("user"))}, indent=2),
        encoding="utf-8",
    )
    before_files = file_list(home)
    used_extra = []
    term, found = launch(home, work, [], "Say exactly QWEN_MARK_READY", ["--session-id", SID])
    if found != "QWEN_MARK_READY":
        term.close()
        # Second try adds the flags the program also documents, still no account.
        extra = ["--auth-type", "openai", "--openai-api-key", "fake-key", "--openai-base-url", base_url, "--model", "fake-model"]
        home = RUN / "home2"
        work = RUN / "work2"
        home.mkdir()
        user_settings = home / ".qwen" / "settings.json"
        user_settings.parent.mkdir(parents=True, exist_ok=True)
        user_settings.write_text(
            json.dumps(
                {
                    "$version": 4,
                    "security": {"folderTrust": {"enabled": False}, "auth": {"selectedType": "openai"}},
                    "hooks": hook_block("user", hook_cmd("user")),
                },
                indent=2,
            ),
            encoding="utf-8",
        )
        global_sid["id"] = str(uuid.uuid4())
        before_files = file_list(home)
        used_extra = extra
        term, found = launch(home, work, extra, "Say exactly QWEN_MARK_READY", ["--session-id", global_sid["id"]])
    if found != "QWEN_MARK_READY":
        notes.append("stopped: the program did not answer the scripted model")
        notes.append(term.recent()[-2000:])
        save_text(OUT / "observed.txt", "\n".join(notes))
        save_text(OUT / "requests.jsonl", "\n".join(json.dumps(redact_item(item)) for item in STATE.requests))
        term.close()
        server.shutdown()
        return 0

    def wait_decision(name, timeout, start_count):
        end = time.time() + timeout
        while time.time() < end:
            with STATE.lock:
                got = [item.get("decision") for item in STATE.requests[start_count:]]
            if name in got:
                term.wait_quiet(0.8, 6)
                return name
            time.sleep(0.1)
        return None

    def turn(name, line, marker, timeout=50, decision=None):
        before = STATE.count()
        start = term.mark()
        send_line(term, line)
        if decision:
            found_marker = wait_decision(decision, timeout, before)
        else:
            found_marker = wait_marker(term, marker, timeout, start)
        screen(term, name)
        notes.append("%s marker %s requests %d holding %s" % (name, found_marker, STATE.count() - before, STATE.holding))
        return found_marker

    if os.environ.get("QWEN_RECORD_CANCEL") == "1":
        report = []

        def hook_size():
            path = OUT / "hooks.log"
            return path.stat().st_size if path.exists() else 0

        def hooks_since(pos):
            path = OUT / "hooks.log"
            if not path.exists():
                return []
            text = path.read_bytes()[pos:].decode("utf-8", "replace")
            found = []
            for line in text.splitlines():
                line = line.strip()
                if not line.startswith("{"):
                    continue
                try:
                    obj = json.loads(line)
                except json.JSONDecodeError:
                    continue
                found.append("%s:%s" % (obj.get("who"), obj.get("event")))
            return found

        def chat_note():
            rows = []
            for path in chat_files(home):
                if "/chats/" not in str(path).replace("\\", "/") and "chats" not in path.parts:
                    continue
                raw_lines = path.read_text(encoding="utf-8", errors="replace").splitlines()
                rows.append("FILE %s lines=%d bytes=%d" % (redact(str(path)), len(raw_lines), path.stat().st_size))
                for line in raw_lines[-8:]:
                    try:
                        obj = json.loads(line)
                    except json.JSONDecodeError:
                        rows.append("  not-json")
                        continue
                    blob = json.dumps(obj)
                    mark = " CANCEL" if "cancel" in blob.lower() else ""
                    message = obj.get("message")
                    text = ""
                    if isinstance(message, dict):
                        content = message.get("content")
                        if isinstance(content, list):
                            text = json.dumps(content)[:180]
                        else:
                            text = str(content or message.get("text") or "")[:180]
                    elif isinstance(message, str):
                        text = message[:180]
                    if not text and obj.get("toolCallResult") is not None:
                        text = json.dumps(obj.get("toolCallResult"))[:180]
                    if not text:
                        text = blob[:200]
                    rows.append("  %s %s%s %s" % (obj.get("type"), obj.get("subtype"), mark, redact(text.replace("\n", " "))))
            return "\n".join(rows)

        def decisions_since(start):
            with STATE.lock:
                return [item.get("decision") for item in STATE.requests[start:]]

        def one(name, prompt, wait_holding, wait_text, after, after_decision):
            STATE.release_hold = False
            if STATE.holding:
                STATE.release_hold = True
                end = time.time() + 8
                while STATE.holding and time.time() < end:
                    time.sleep(0.1)
                STATE.release_hold = False
            term.wait_quiet(0.6, 8)
            req0 = STATE.count()
            hook0 = hook_size()
            start = term.mark()
            send_line(term, prompt)
            end = time.time() + 20
            while time.time() < end:
                if wait_holding and STATE.holding == wait_holding:
                    break
                with term.lock:
                    fresh = bytes(term.buf[start:])
                if wait_text and wait_text in strip_ansi(fresh):
                    break
                if term.proc.poll() is not None:
                    break
                time.sleep(0.1)
            time.sleep(0.5)
            screen(term, "cancel-%s-before" % name)
            report.append("== %s before ==" % name)
            report.append("holding %s decisions %s" % (STATE.holding, decisions_since(req0)))
            term.write(b"\x1b")
            time.sleep(1.2)
            screen(term, "cancel-%s-esc" % name)
            report.append("after esc holding %s decisions %s" % (STATE.holding, decisions_since(req0)))
            report.append("hooks %s" % ", ".join(hooks_since(hook0)))
            report.append(chat_note())
            term.write(b"\x15")
            time.sleep(0.4)
            screen(term, "cancel-%s-ctrl-u" % name)
            req1 = STATE.count()
            send_line(term, after)
            found = wait_decision(after_decision, 20, req1)
            if found is None and STATE.holding:
                STATE.release_hold = True
                time.sleep(0.6)
                found = wait_decision(after_decision, 15, req1)
            term.wait_quiet(0.6, 6)
            screen(term, "cancel-%s-next" % name)
            report.append("next %s decisions %s" % (found, decisions_since(req1)))
            report.append("hooks after next %s" % ", ".join(hooks_since(hook0)))
            report.append(chat_note())
            if STATE.holding:
                STATE.release_hold = True
                end = time.time() + 8
                while STATE.holding and time.time() < end:
                    time.sleep(0.1)

        one("none", "Say exactly QWEN_MARK_NONE", "none", None, "Say exactly QWEN_MARK_AFTER_NONE", "after-none")
        one("mid", "Say exactly QWEN_MARK_MID", "mid", "Hel", "Say exactly QWEN_MARK_AFTER_MID", "after-mid")
        one("shell", "Run one shell for QWEN_MARK_SHELL", None, "sleep", "Say exactly QWEN_MARK_AFTER_SHELL", "after-shell")
        save_text(OUT / "cancel-report.txt", "\n".join(report))
        save_text(OUT / "requests.jsonl", "\n".join(json.dumps(redact_item(item)) for item in STATE.requests))
        save_text(OUT / "observed.txt", "\n".join(redact(line) for line in notes))
        index_chats(home, "chat-index-cancel")
        term.close()
        server.shutdown()
        return 0

    # Half-written line, then the second message.
    term.write(b"zzz")
    time.sleep(0.5)
    screen(term, "half-before")
    term.write(b"\x15")
    time.sleep(0.4)
    screen(term, "half-after-ctrl-u")
    notes.append("ctrl-u recent tail: " + " | ".join(term.recent().splitlines()[-4:]))
    turn("second", "Say exactly QWEN_MARK_SECOND", "QWEN_MARK_SECOND", decision="second")
    turn("think", "Say exactly QWEN_MARK_THINK", "QWEN_MARK_THINK", decision="think")

    start = term.mark()
    send_line(term, "Do the tool steps for QWEN_MARK_TOOLS")
    threading.Thread(target=poll_chats, args=(home, "tools", 3.2), daemon=True).start()
    wait_marker(term, "QWEN_MARK_TOOLS_DONE", 45, start)
    screen(term, "tools")
    notes.append("note.txt now: " + (work / "note.txt").read_text(encoding="utf-8", errors="replace").strip())

    turn("picture", "Read the picture for QWEN_MARK_PICTURE", "QWEN_MARK_PICTURE_DONE", 40)

    STATE.release_slow = False
    send_line(term, "Say exactly QWEN_MARK_SLOW")
    term.wait_for(["QWEN_MARK_SLOW"], 15)
    deadline = time.time() + 15
    while STATE.holding != "slow" and time.time() < deadline:
        time.sleep(0.1)
    term.write(b"WHILE_WORKING keep this\r")
    poll_chats(home, "slow", 3.0)
    STATE.release_slow = True
    wait_marker(term, "QWEN_MARK_SLOW_DONE", 20)
    screen(term, "slow")
    notes.append("slow holding ended as " + STATE.holding)

    STATE.release_stop = False
    send_line(term, "Say exactly QWEN_MARK_STOP")
    deadline = time.time() + 20
    while STATE.holding != "stop" and time.time() < deadline:
        time.sleep(0.1)
    after_count = STATE.count()
    term.write(b"\x1b")
    time.sleep(0.3)
    send_line(term, "Say exactly QWEN_MARK_AFTER")
    found_after = None
    end = time.time() + 18
    while time.time() < end:
        with STATE.lock:
            got = [item.get("decision") for item in STATE.requests[after_count:]]
        if "after" in got:
            found_after = "after"
            break
        if "stop-aborted" in got and "stop request aborted" not in notes:
            notes.append("stop request aborted")
        time.sleep(0.1)
    notes.append("after escape found %s holding %s" % (found_after, STATE.holding))
    if found_after != "after":
        term.write(b"\x03")
        end = time.time() + 8
        while time.time() < end and found_after != "after":
            with STATE.lock:
                got = [item.get("decision") for item in STATE.requests[after_count:]]
            if "after" in got:
                found_after = "after"
            time.sleep(0.1)
        notes.append("after ctrl-c found %s" % found_after)
    if found_after != "after":
        STATE.release_stop = True
        term.wait_quiet(1.0, 8)
        send_line(term, "Say exactly QWEN_MARK_AFTER")
        found_after = wait_decision("after", 25, after_count)
        notes.append("after release found %s" % found_after)
    screen(term, "stop")

    turn("err400", "Say exactly QWEN_MARK_ERR400", "bad request from the scripted model", 25, decision="http-400")
    screen(term, "err400-quiet")
    turn("limit", "Say exactly QWEN_MARK_LIMIT", "2030-01-01", 25, decision="http-429")
    screen(term, "limit")

    for name, line, marker in (
        ("deny", "Run one shell for QWEN_MARK_DENY", "QWEN_MARK_DENY_DONE"),
        ("fail", "Run one shell for QWEN_MARK_FAIL", "QWEN_MARK_FAIL_DONE"),
        ("block", "Run one shell for QWEN_MARK_BLOCK", "QWEN_MARK_BLOCK_DONE"),
        ("exit2", "Run one shell for QWEN_MARK_EXIT2", "QWEN_MARK_EXIT2_DONE"),
    ):
        turn(name, line, marker, 40)

    before_model = STATE.count()
    send_line(term, "/model")
    time.sleep(2)
    screen(term, "slash-model")
    term.write(b"\x1b")
    time.sleep(0.5)
    notes.append("slash-model new requests %d" % (STATE.count() - before_model))

    index_chats(home, "chat-index-before-close")
    save_text(OUT / "files-before.txt", "\n".join(before_files))
    save_text(OUT / "files-after.txt", "\n".join(file_list(home)))
    with STATE.lock:
        osc = list(term.osc)
    save_text(OUT / "osc.txt", "\n".join(osc))
    term.close()
    notes.append("closed exit %s" % term.proc.returncode)

    resume_argv_flag = ["--resume", global_sid["id"]]
    term2, found_resume = launch(home, work, used_extra, None, resume_argv_flag, settle_only=True)
    # launch() inserts -i only when prompt is set. found is from the ready needles, so wait for the old text or a prompt.
    if found_resume is None:
        found_resume = term2.wait_for(["QWEN_MARK_READY", "Type your message", "Do you trust", "error"], 40)
    notes.append("resume open %s" % found_resume)
    screen(term2, "resume-open")
    send_line(term2, "Say exactly QWEN_MARK_RESUMED")
    resumed = wait_marker(term2, "QWEN_MARK_RESUMED", 40)
    notes.append("resume marker %s" % resumed)
    screen(term2, "resume")
    index_chats(home, "chat-index-after-resume")
    with term2.lock:
        osc2 = list(term2.osc)
    save_text(OUT / "osc-resume.txt", "\n".join(osc2))
    term2.close()

    save_text(OUT / "requests.jsonl", "\n".join(json.dumps(redact_item(item)) for item in STATE.requests))
    save_text(OUT / "tool-names.txt", "\n".join(STATE.tool_names))
    if (OUT / "hooks.log").exists():
        raw_hooks = (OUT / "hooks.log").read_text(encoding="utf-8", errors="replace")
        save_text(OUT / "hooks.log", raw_hooks)
    sample_dir = OUT / "hook-samples"
    if sample_dir.exists():
        for sample in sample_dir.glob("*.json"):
            sample.write_text(redact(sample.read_text(encoding="utf-8", errors="replace")), encoding="utf-8")
    save_text(OUT / "observed.txt", "\n".join(redact(line) for line in notes))
    server.shutdown()
    return 0


def redact_item(item):
    return json.loads(redact(json.dumps(shrink(item, 220))))


if __name__ == "__main__":
    if "--hook" in sys.argv:
        hook_main()
    else:
        try:
            sys.exit(main())
        except Exception as error:
            OUT.mkdir(parents=True, exist_ok=True)
            save_text(OUT / "crash.txt", repr(error))
            raise
