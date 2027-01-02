#!/usr/bin/env python3
"""Run published mistral-vibe against a scripted model and keep the raw record.

This file is the walk. It is not product code and the branch is not merged.
Nothing here reads or writes a person's home. VIBE_HOME is a directory this
process creates.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import shutil
import subprocess
import threading
import time
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

OUT = Path(os.environ["OUT"])
PORT = 8765
KEY = "local-fake-key"
MARKERS = (
    "[[ERR429]]",
    "[[ERR400]]",
    "[[SLOW]]",
    "[[STOP]]",
    "[[TOOLS]]",
    "[[WHILE]]",
    "[[AFTER]]",
    "[[RESUME]]",
    "[[SECOND]]",
    "[[PING]]",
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
    work = OUT / "work"
    home = OUT / "vibe-home"
    reset_dir(work)
    reset_dir(home)
    (work / "hello.txt").write_text("hello-file\n", encoding="utf-8")
    redacter = Redacter(work, home)
    model_log = OUT / "model.jsonl"
    server = ModelServer(work, model_log, redacter)
    server.start()
    note = Notes(OUT / "notes.txt", redacter)
    try:
        note.line(f"vibe: {sh(['vibe', '--version'])}")
        save(OUT / "help.txt", sh(["vibe", "--help"]), redacter)
        probe_start(note, redacter, home, work)
        probe_hooks(note, redacter, home, work)
        story(note, redacter, home, work, model_log)
        osc(note, redacter, home, work)
    finally:
        server.stop()
        subprocess.run(["tmux", "kill-server"], check=False)
        tree(home, OUT / "home-tree.txt", redacter)
        note.line("done")


def probe_start(note: Notes, redacter: Redacter, home: Path, work: Path) -> None:
    empty = fresh_home(home, "empty")
    note.section("no-config")
    run_headless(
        note,
        redacter,
        empty,
        work,
        "[[PING]]",
        extra_args=("--trust", "--auto-approve"),
        label="no-config",
    )
    env_home = fresh_home(home, "env")
    note.section("env-model")
    run_headless(
        note,
        redacter,
        env_home,
        work,
        "[[PING]]",
        extra_args=("--trust", "--auto-approve", "--model", "fake"),
        label="env-model",
        env=model_env(),
    )
    fragment = fresh_home(home, "fragment")
    write_model_toml(fragment / "config.d" / "model.toml")
    note.section("config-d")
    run_headless(
        note,
        redacter,
        fragment,
        work,
        "[[PING]]",
        extra_args=("--trust", "--auto-approve", "--model", "fake"),
        label="config-d",
    )
    full = fresh_home(home, "toml")
    write_model_toml(full / "config.toml")
    note.section("config-toml")
    run_headless(
        note,
        redacter,
        full,
        work,
        "[[PING]]",
        extra_args=("--trust", "--auto-approve", "--model", "fake", "--session-id", sid()),
        label="config-toml",
    )


def probe_hooks(note: Notes, redacter: Redacter, home: Path, work: Path) -> None:
    places = (
        ("project-hooks", work / ".vibe" / "hooks.toml", "file"),
        ("user-hooks", None, "file"),
        ("user-plugin", None, "plugin"),
        ("project-plugin", work / ".vibe" / "plugins", "plugin"),
    )
    for label, project_path, kind in places:
        clean_project(work)
        probe_home = fresh_home(home, label)
        write_model_toml(probe_home / "config.toml")
        hook_log = OUT / f"hooks-{label}.jsonl"
        if label == "project-hooks" and project_path is not None:
            write_hooks(project_path, hook_log, "allow")
        elif label == "user-hooks":
            write_hooks(probe_home / "hooks.toml", hook_log, "allow")
        elif label == "user-plugin":
            write_plugin(probe_home / "plugins" / "probe", hook_log)
        elif label == "project-plugin" and project_path is not None:
            write_plugin(project_path / "probe", hook_log)
        note.section(label)
        run_headless(
            note,
            redacter,
            probe_home,
            work,
            "[[PING]]",
            extra_args=("--trust", "--auto-approve", "--model", "fake"),
            label=label,
            env={"HOOK_LOG": str(hook_log)},
        )
        note.line(f"hook lines {label}: {count_lines(hook_log)}")
    clean_project(work)
    deny_home = fresh_home(home, "deny")
    write_model_toml(deny_home / "config.toml")
    deny_log = OUT / "hooks-deny.jsonl"
    write_hooks(deny_home / "hooks.toml", deny_log, "deny", only=("pre_tool",))
    note.section("deny")
    run_headless(
        note,
        redacter,
        deny_home,
        work,
        "[[TOOLS]] run a shell, read hello.txt, then edit it",
        extra_args=(
            "--trust",
            "--auto-approve",
            "--model",
            "fake",
            "--enabled-tools",
            "bash",
            "--enabled-tools",
            "read_file",
            "--enabled-tools",
            "edit",
        ),
        label="deny",
        env={"HOOK_LOG": str(deny_log)},
        timeout=70,
    )
    note.line(f"hook lines deny: {count_lines(deny_log)}")
    failures = (("bad", False, "bad"), ("bad-strict", True, "bad"), ("exit-open", False, "exit"), ("exit", True, "exit"))
    for mode, strict, hook_mode in failures:
        clean_project(work)
        mode_home = fresh_home(home, mode)
        write_model_toml(mode_home / "config.toml")
        mode_log = OUT / f"hooks-{mode}.jsonl"
        write_hooks(mode_home / "hooks.toml", mode_log, hook_mode, only=("pre_tool",), strict=strict)
        note.section(f"fail-{mode}")
        run_headless(
            note,
            redacter,
            mode_home,
            work,
            "[[TOOLS]] run a shell, read hello.txt, then edit it",
            extra_args=("--trust", "--auto-approve", "--model", "fake"),
            label=f"fail-{mode}",
            env={"HOOK_LOG": str(mode_log)},
            timeout=70,
        )
        note.line(f"hook lines {mode}: {count_lines(mode_log)}")


def story(note: Notes, redacter: Redacter, home: Path, work: Path, model_log: Path) -> None:
    clean_project(work)
    (work / "hello.txt").write_text("hello-file\n", encoding="utf-8")
    story_home = fresh_home(home, "story")
    write_model_toml(story_home / "config.toml")
    hook_log = OUT / "hooks-story.jsonl"
    write_hooks(story_home / "hooks.toml", hook_log, "allow")
    session = sid()
    note.section("story")
    note.line(f"session {session}")
    term = Tmux("vibe")
    poller = Poller(story_home, OUT / "poll-slow.txt", redacter)
    try:
        launch(term, story_home, work, hook_log, session, "[[PING]] say pong")
        save(OUT / "screen-ping.txt", wait_text(term, "pong", 60), redacter)
        if half_line(term, redacter):
            note.line("ctrl-c left the program; resuming")
            term.close()
            term = Tmux("vibe")
            launch(term, story_home, work, hook_log, session, None, resume=True)
            wait_quiet(term, 20)
        else:
            term.key("C-u")
        term.send("[[SECOND]] a second message once it rests")
        save(OUT / "screen-second.txt", wait_text(term, "second-answer", 60), redacter)
        term.send("[[TOOLS]] run a shell, read hello.txt, then edit it")
        save(OUT / "screen-tools.txt", wait_text(term, "tools-done", 90), redacter)
        save(OUT / "hello-after-tools.txt", (work / "hello.txt").read_text(encoding="utf-8"), redacter)
        before = count_lines(model_log)
        term.send("[[SLOW]] take your time")
        wait_model(model_log, before, "[[SLOW]]", 40)
        poller.start()
        time.sleep(0.8)
        term.send("[[WHILE]] typed while it works")
        save(OUT / "screen-while.txt", wait_text(term, "while-answer", 70), redacter)
        poller.stop()
        before = count_lines(model_log)
        term.send("[[STOP]] take your time again")
        wait_model(model_log, before, "[[STOP]]", 40)
        time.sleep(0.6)
        term.key("Escape")
        time.sleep(0.8)
        save(OUT / "screen-escape.txt", term.pane(), redacter)
        term.send("[[AFTER]] typed right after the stop")
        save(OUT / "screen-after.txt", wait_text(term, "after-answer", 60), redacter)
        term.send("[[ERR400]]")
        save(OUT / "screen-400.txt", wait_quiet(term, 25), redacter)
        term.send("[[ERR429]]")
        save(OUT / "screen-429.txt", wait_quiet(term, 40), redacter)
        save(OUT / "screen-before-close.txt", term.pane(), redacter)
        term.close()
        time.sleep(1)
        note.line("terminal closed")
        term = Tmux("vibe")
        launch(term, story_home, work, hook_log, session, None, resume=True)
        save(OUT / "screen-resume-open.txt", wait_quiet(term, 20), redacter)
        term.send("[[RESUME]] after the terminal closed")
        save(OUT / "screen-resume.txt", wait_text(term, "resumed-answer", 60), redacter)
    finally:
        poller.stop()
        term.close()
        copy_store(story_home, OUT / "store", redacter)
        note.line(f"hook lines story: {count_lines(hook_log)}")


def half_line(term: Tmux, redacter: Redacter) -> bool:
    term.send("half-line", enter=False)
    time.sleep(0.4)
    save(OUT / "screen-half.txt", term.pane(), redacter)
    term.key("C-u")
    time.sleep(0.4)
    save(OUT / "screen-half-cu.txt", term.pane(), redacter)
    term.send("half-two", enter=False)
    time.sleep(0.3)
    term.key("C-c")
    time.sleep(0.5)
    save(OUT / "screen-half-cc.txt", term.pane(), redacter)
    if not pane_alive(term) or front(term) != "vibe":
        return True
    term.send("half-three", enter=False)
    time.sleep(0.3)
    term.key("Escape")
    time.sleep(0.4)
    save(OUT / "screen-half-esc.txt", term.pane(), redacter)
    return front(term) not in {"vibe", "vibe-rs"}


def osc(note: Notes, redacter: Redacter, home: Path, work: Path) -> None:
    osc_home = fresh_home(home, "osc")
    write_model_toml(osc_home / "config.toml")
    note.section("osc")
    reports = run_pty(
        [
            "vibe",
            "--trust",
            "--auto-approve",
            "--model",
            "fake",
            "--session-id",
            sid(),
            "[[PING]] say pong",
        ],
        env_for(osc_home, {}),
        work,
        25,
        OUT / "osc-raw.bin",
    )
    save(OUT / "osc-reports.txt", "\n".join(reports) + "\n", redacter)
    note.line(f"osc reports {len(reports)}")


def launch(
    term: Tmux,
    home: Path,
    work: Path,
    hook_log: Path,
    session: str,
    prompt: str | None,
    resume: bool = False,
) -> None:
    env = " ".join(
        f"{key}={json.dumps(value)}"
        for key, value in {
            "VIBE_HOME": str(home),
            "VIBE_FAKE_KEY": KEY,
            "VIBE_ENABLE_TELEMETRY": "false",
            "VIBE_EXPERIMENTAL_SHARED_APP_SERVER": "false",
            "HOOK_LOG": str(hook_log),
        }.items()
    )
    if resume:
        command = f"cd {json.dumps(str(work))} && {env} vibe --resume {session} --trust --auto-approve"
    else:
        command = (
            f"cd {json.dumps(str(work))} && {env} vibe --trust --auto-approve "
            f"--model fake --session-id {session} {json.dumps(prompt or '')}"
        )
    term.send(command)


class Tmux:
    def __init__(self, name: str) -> None:
        self.name = name
        subprocess.run(["tmux", "kill-session", "-t", name], check=False)
        subprocess.run(
            ["tmux", "new-session", "-d", "-s", name, "-x", "120", "-y", "36"],
            check=True,
        )

    def send(self, text: str, enter: bool = True) -> None:
        subprocess.run(["tmux", "send-keys", "-t", self.name, "-l", text], check=True)
        if enter:
            subprocess.run(["tmux", "send-keys", "-t", self.name, "Enter"], check=True)

    def key(self, key: str) -> None:
        subprocess.run(["tmux", "send-keys", "-t", self.name, key], check=True)

    def pane(self) -> str:
        out = subprocess.run(
            ["tmux", "capture-pane", "-t", self.name, "-p", "-e"],
            capture_output=True,
            text=True,
            check=False,
        )
        return out.stdout

    def close(self) -> None:
        subprocess.run(["tmux", "kill-session", "-t", self.name], check=False)


def pane_alive(term: Tmux) -> bool:
    out = subprocess.run(["tmux", "has-session", "-t", term.name], check=False)
    return out.returncode == 0


def front(term: Tmux) -> str:
    out = subprocess.run(
        ["tmux", "display-message", "-t", term.name, "-p", "#{pane_current_command}"],
        capture_output=True,
        text=True,
        check=False,
    )
    return out.stdout.strip()


def wait_text(term: Tmux, needle: str, timeout: float) -> str:
    end = time.time() + timeout
    last = ""
    while time.time() < end:
        last = term.pane()
        if needle in last:
            time.sleep(0.6)
            return term.pane()
        time.sleep(0.4)
    return last


def wait_quiet(term: Tmux, timeout: float) -> str:
    end = time.time() + timeout
    last = ""
    stable = 0
    while time.time() < end:
        text = term.pane()
        if text == last:
            stable += 1
            if stable >= 4:
                return text
        else:
            stable = 0
            last = text
        time.sleep(0.4)
    return last


def wait_model(log: Path, before: int, marker: str, timeout: float) -> None:
    end = time.time() + timeout
    while time.time() < end:
        if log.exists() and any(marker in line for line in log.read_text(encoding="utf-8", errors="replace").splitlines()[before:]):
            return
        time.sleep(0.2)


def run_headless(note, redacter, home, work, prompt, extra_args, label, env=None, timeout=45) -> None:
    argv = ["vibe", *extra_args, "--prompt", prompt, "--output", "text"]
    try:
        out = subprocess.run(
            argv,
            cwd=work,
            env=env_for(home, env or {}),
            capture_output=True,
            text=True,
            timeout=timeout,
            check=False,
        )
        text = f"exit {out.returncode}\n--- stdout ---\n{out.stdout}\n--- stderr ---\n{out.stderr}\n"
    except subprocess.TimeoutExpired as error:
        stdout = error.stdout or ""
        stderr = error.stderr or ""
        if isinstance(stdout, bytes):
            stdout = stdout.decode("utf-8", errors="replace")
        if isinstance(stderr, bytes):
            stderr = stderr.decode("utf-8", errors="replace")
        text = f"timeout\n--- stdout ---\n{stdout}\n--- stderr ---\n{stderr}\n"
    save(OUT / f"headless-{label}.txt", text, redacter)
    note.line(f"{label}: {text.splitlines()[0]}")


def run_pty(argv: list[str], env: dict[str, str], cwd: Path, seconds: float, raw_path: Path) -> list[str]:
    import pty
    import select

    master, slave = pty.openpty()
    proc = subprocess.Popen(
        argv, stdin=slave, stdout=slave, stderr=slave, env=env, cwd=cwd, close_fds=True
    )
    os.close(slave)
    replied = False
    end = time.time() + seconds
    chunks: list[bytes] = []
    reports: list[str] = []
    try:
        while time.time() < end and proc.poll() is None:
            ready, _, _ = select.select([master], [], [], 0.2)
            if not ready:
                continue
            try:
                chunk = os.read(master, 8192)
            except OSError:
                break
            if not chunk:
                break
            chunks.append(chunk)
            buffered = b"".join(chunks)
            if not replied and b"\x1b]7501;?" in buffered:
                os.write(master, b"\x1b]7501;?\x1b\\")
                replied = True
            reports = scan_reports(buffered)
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            proc.kill()
        os.close(master)
    raw_path.write_bytes(b"".join(chunks))
    return reports


def scan_reports(raw: bytes) -> list[str]:
    text = raw.decode("utf-8", errors="replace")
    found: list[str] = []
    start = 0
    while True:
        at = text.find("]7501;state=", start)
        if at < 0:
            return found
        end = text.find("\x1b\\", at)
        if end < 0:
            return found
        report = text[at:end]
        if report not in found:
            found.append(report)
        start = end + 2


class ModelServer:
    def __init__(self, work: Path, log: Path, redacter: Redacter) -> None:
        self.work = work
        self.log = log
        self.redacter = redacter
        self.first = True
        handler = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, fmt: str, *args) -> None:
                return

            def do_GET(self) -> None:
                handler.respond(self, None)

            def do_POST(self) -> None:
                length = int(self.headers.get("Content-Length") or "0")
                raw = self.rfile.read(length) if length else b""
                handler.respond(self, raw)

        self.httpd = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)

    def start(self) -> None:
        self.thread.start()

    def stop(self) -> None:
        self.httpd.shutdown()

    def respond(self, request: BaseHTTPRequestHandler, raw: bytes | None) -> None:
        body: dict = {}
        if raw:
            try:
                body = json.loads(raw.decode("utf-8"))
            except (UnicodeError, json.JSONDecodeError):
                body = {}
        marker = marker_of(body)
        record = {
            "t": round(time.time(), 3),
            "path": request.path,
            "marker": marker,
            "model": body.get("model"),
            "stream": body.get("stream"),
            "keys": sorted(body.keys()) if isinstance(body, dict) else [],
            "tools": tool_shapes(body),
            "last_user": self.redacter.text(last_user(body)[-800:]),
            "rounds": tool_rounds(body, marker),
        }
        with self.log.open("a", encoding="utf-8") as handle:
            handle.write(json.dumps(record) + "\n")
        if self.first and raw:
            self.first = False
            (OUT / "first-request.json").write_bytes(raw[:200_000])
        if request.command == "GET":
            send_json(request, 200, {"object": "list", "data": [{"id": "fake-1", "object": "model"}]})
            return
        if marker == "[[ERR400]]":
            send_json(
                request,
                400,
                {
                    "error": {
                        "message": "Bad request: the scripted model rejected this prompt.",
                        "type": "invalid_request_error",
                        "code": "bad_request",
                    }
                },
            )
            return
        if marker == "[[ERR429]]":
            send_json(
                request,
                429,
                {
                    "error": {
                        "message": "Rate limit reached. Try again in 17 seconds.",
                        "type": "rate_limit_error",
                        "code": "rate_limit",
                    },
                    "retry_after": 17,
                },
                headers={"Retry-After": "17"},
            )
            return
        message, finish, delay = self.answer(body, marker)
        if body.get("stream"):
            send_stream(request, message, delay)
        else:
            send_json(request, 200, completion(body, message, finish))

    def answer(self, body: dict, marker: str | None) -> tuple[dict, str, float]:
        if marker == "[[TOOLS]]":
            message = self.tool_answer(body)
            finish = "tool_calls" if message.get("tool_calls") else "stop"
            return message, finish, 0
        text = {
            "[[PING]]": "pong",
            "[[SECOND]]": "second-answer",
            "[[WHILE]]": "while-answer",
            "[[AFTER]]": "after-answer",
            "[[RESUME]]": "resumed-answer",
            "[[SLOW]]": "slow-answer",
            "[[STOP]]": "stop-answer",
        }.get(marker or "", "no-marker")
        message = {"role": "assistant", "content": text}
        if marker == "[[PING]]":
            message["reasoning_content"] = "thinking-line"
        if marker in {"[[SLOW]]", "[[STOP]]"}:
            message["content"] = (text + " ") * 12
            return message, "stop", 0.25
        return message, "stop", 0

    def tool_answer(self, body: dict) -> dict:
        round_ = tool_rounds(body, "[[TOOLS]]")
        specs = {
            0: ("bash", {"command": "echo vibe-shell-ok"}),
            1: ("read_file", {"file_path": str(self.work / "hello.txt")}),
            2: (
                "edit",
                {
                    "file_path": str(self.work / "hello.txt"),
                    "old_string": "hello-file",
                    "new_string": "hello-edited",
                },
            ),
        }
        if round_ not in specs:
            return {"role": "assistant", "content": "tools-done"}
        name, args = specs[round_]
        if not has_tool(body, name):
            name, args = first_tool(body, args)
        if name is None:
            return {"role": "assistant", "content": "tools-done"}
        return {
            "role": "assistant",
            "content": None,
            "tool_calls": [
                {
                    "id": f"call_{round_}",
                    "type": "function",
                    "function": {"name": name, "arguments": json.dumps(args)},
                }
            ],
        }


def has_tool(body: dict, name: str) -> bool:
    return any(item.get("name") == name for item in tool_defs(body))


def first_tool(body: dict, args: dict) -> tuple[str | None, dict]:
    defs = tool_defs(body)
    if not defs:
        return None, args
    fn = defs[0]
    props = list(((fn.get("parameters") or {}).get("properties") or {}).keys())
    filled = {key: value for key, value in args.items() if not props or key in props}
    for key in props:
        filled.setdefault(key, args.get(key, "x"))
    return fn.get("name"), filled


def tool_defs(body: dict) -> list[dict]:
    found = []
    for tool in body.get("tools") or []:
        if not isinstance(tool, dict):
            continue
        fn = tool.get("function") if isinstance(tool.get("function"), dict) else tool
        if isinstance(fn, dict) and isinstance(fn.get("name"), str):
            found.append(fn)
    return found


def tool_shapes(body: dict) -> list[dict]:
    shapes = []
    for fn in tool_defs(body):
        params = fn.get("parameters") or {}
        shapes.append(
            {
                "name": fn.get("name"),
                "properties": sorted((params.get("properties") or {}).keys()),
            }
        )
    return shapes


def tool_rounds(body: dict, marker: str | None) -> int:
    if not marker:
        return 0
    messages = body.get("messages") or []
    start = 0
    for index, message in enumerate(messages):
        if (
            isinstance(message, dict)
            and message.get("role") == "user"
            and marker in text_of(message.get("content"))
        ):
            start = index
    return sum(
        1
        for message in messages[start + 1 :]
        if isinstance(message, dict)
        and message.get("role") == "assistant"
        and message.get("tool_calls")
    )


def marker_of(body: dict) -> str | None:
    text = last_user(body)
    for marker in MARKERS:
        if marker in text:
            return marker
    return None


def last_user(body: dict) -> str:
    for message in reversed(body.get("messages") or []):
        if isinstance(message, dict) and message.get("role") == "user":
            return text_of(message.get("content"))
    return ""


def text_of(content) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for part in content:
            if isinstance(part, str):
                parts.append(part)
            elif isinstance(part, dict):
                parts.append(str(part.get("text") or ""))
        return "\n".join(parts)
    return ""


def completion(body: dict, message: dict, finish: str) -> dict:
    reason = "tool_calls" if message.get("tool_calls") else finish
    return {
        "id": "chatcmpl-fake",
        "object": "chat.completion",
        "model": body.get("model") or "fake-1",
        "choices": [{"index": 0, "message": message, "finish_reason": reason}],
        "usage": {"prompt_tokens": 12, "completion_tokens": 6, "total_tokens": 18},
    }


def send_json(request: BaseHTTPRequestHandler, status: int, payload: dict, headers: dict | None = None) -> None:
    data = json.dumps(payload).encode("utf-8")
    request.send_response(status)
    request.send_header("Content-Type", "application/json")
    request.send_header("Content-Length", str(len(data)))
    for key, value in (headers or {}).items():
        request.send_header(key, value)
    request.end_headers()
    request.wfile.write(data)


def send_stream(request: BaseHTTPRequestHandler, message: dict, delay: float) -> None:
    request.send_response(200)
    request.send_header("Content-Type", "text/event-stream")
    request.send_header("Cache-Control", "no-cache")
    request.end_headers()

    def chunk(delta: dict, reason) -> None:
        payload = {
            "id": "chatcmpl-fake",
            "object": "chat.completion.chunk",
            "model": "fake-1",
            "choices": [{"index": 0, "delta": delta, "finish_reason": reason}],
        }
        request.wfile.write(f"data: {json.dumps(payload)}\n\n".encode("utf-8"))
        request.wfile.flush()

    if message.get("tool_calls"):
        call = message["tool_calls"][0]
        chunk(
            {
                "role": "assistant",
                "tool_calls": [
                    {
                        "index": 0,
                        "id": call["id"],
                        "type": "function",
                        "function": {"name": call["function"]["name"], "arguments": ""},
                    }
                ],
            },
            None,
        )
        chunk({"tool_calls": [{"index": 0, "function": {"arguments": call["function"]["arguments"]}}]}, None)
        chunk({}, "tool_calls")
    else:
        content = message.get("content") or ""
        chunk({"role": "assistant"}, None)
        if message.get("reasoning_content"):
            chunk({"reasoning_content": message["reasoning_content"]}, None)
        pieces = [content[index : index + 4] for index in range(0, len(content), 4)] or [""]
        for piece in pieces:
            chunk({"content": piece}, None)
            if delay:
                time.sleep(delay)
        chunk({}, "stop")
    request.wfile.write(b"data: [DONE]\n\n")
    request.wfile.flush()


def write_model_toml(path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        "\n".join(
            [
                "enable_telemetry = false",
                "enable_model_catalog = false",
                "enable_builtin_models = false",
                'active_model = "fake"',
                "",
                "[[providers]]",
                'name = "fake"',
                f'api_base = "http://127.0.0.1:{PORT}/v1"',
                'api_key_env_var = "VIBE_FAKE_KEY"',
                'api_style = "openai"',
                'backend = "generic"',
                "emits_finish_reason = true",
                "",
                "[[models]]",
                'name = "fake-1"',
                'provider = "fake"',
                'alias = "fake"',
                "temperature = 0",
                "input_price = 0",
                "output_price = 0",
                "supports_images = false",
                "",
            ]
        ),
        encoding="utf-8",
    )


def model_env() -> dict[str, str]:
    provider = {
        "name": "fake",
        "api_base": f"http://127.0.0.1:{PORT}/v1",
        "api_key_env_var": "VIBE_FAKE_KEY",
        "api_style": "openai",
        "backend": "generic",
        "emits_finish_reason": True,
    }
    model = {
        "name": "fake-1",
        "provider": "fake",
        "alias": "fake",
        "temperature": 0,
        "input_price": 0,
        "output_price": 0,
    }
    return {
        "VIBE_ACTIVE_MODEL": "fake",
        "VIBE_ENABLE_TELEMETRY": "false",
        "VIBE_ENABLE_MODEL_CATALOG": "false",
        "VIBE_ENABLE_BUILTIN_MODELS": "false",
        "VIBE_PROVIDERS": json.dumps([provider]),
        "VIBE_MODELS": json.dumps([model]),
    }


def write_hooks(
    path: Path,
    log: Path,
    mode: str,
    only: tuple[str, ...] | None = None,
    strict: bool = False,
) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    logger = OUT / "hooklog.py"
    if not logger.exists():
        logger.write_text(HOOK_LOGGER, encoding="utf-8")
    lines = []
    for name in only or HOOK_TYPES:
        command = f"python3 {logger} {name} {mode}"
        lines.append("[[hooks]]")
        lines.append(f'name = "log_{name}"')
        lines.append(f'type = "{name}"')
        lines.append(f"command = {json.dumps(command)}")
        if strict:
            lines.append("strict = true")
        lines.append("")
    path.write_text("\n".join(lines), encoding="utf-8")


def write_plugin(root: Path, log: Path) -> None:
    root.mkdir(parents=True, exist_ok=True)
    (root / "plugin.json").write_text(
        json.dumps(
            {
                "$schema": "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json",
                "name": "probe",
                "version": "0.0.1",
                "extensions": {"ai.mistral.vibe": {"schemaVersion": 1}},
            }
        ),
        encoding="utf-8",
    )
    write_hooks(root / "ai.mistral.vibe" / "hooks.toml", log, "allow", only=("session_start",))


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
    raise SystemExit(2)
"""


def env_for(home: Path, extra: dict[str, str]) -> dict[str, str]:
    env = os.environ.copy()
    env.update(
        {
            "VIBE_HOME": str(home),
            "VIBE_FAKE_KEY": KEY,
            "VIBE_ENABLE_TELEMETRY": "false",
            "VIBE_EXPERIMENTAL_SHARED_APP_SERVER": "false",
            "TERM": "xterm-256color",
        }
    )
    env.update(extra)
    env.pop("CI", None)
    env.pop("GITHUB_ACTIONS", None)
    return env


def clean_project(work: Path) -> None:
    shutil.rmtree(work / ".vibe", ignore_errors=True)


def fresh_home(root: Path, name: str) -> Path:
    path = root / name
    reset_dir(path)
    return path


def reset_dir(path: Path) -> None:
    if path.exists():
        shutil.rmtree(path)
    path.mkdir(parents=True)


def sid() -> str:
    return str(uuid.uuid4())


def sh(argv: list[str]) -> str:
    out = subprocess.run(argv, capture_output=True, text=True, check=False)
    return (out.stdout or out.stderr).strip()


def count_lines(path: Path) -> int:
    if not path.exists():
        return 0
    return len(path.read_text(encoding="utf-8", errors="replace").splitlines())


def save(path: Path, text: str, redacter: Redacter) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(redacter.text(text), encoding="utf-8")


def copy_store(home: Path, dest: Path, redacter: Redacter) -> None:
    if dest.exists():
        shutil.rmtree(dest)
    keep = {".json", ".jsonl", ".toml", ".log", ".txt", ".md"}
    for path in home.rglob("*"):
        if not path.is_file() or path.suffix not in keep or path.stat().st_size > 200_000:
            continue
        target = dest / path.relative_to(home)
        target.parent.mkdir(parents=True, exist_ok=True)
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeError:
            continue
        target.write_text(redacter.text(text), encoding="utf-8")


def tree(home: Path, dest: Path, redacter: Redacter) -> None:
    lines = []
    if home.exists():
        for path in sorted(home.rglob("*")):
            if path.is_file():
                lines.append(f"{path.relative_to(home)} {path.stat().st_size}")
    dest.write_text(redacter.text("\n".join(lines) + "\n"), encoding="utf-8")


class Poller:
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
                    size = path.stat().st_size
                    key = str(path.relative_to(self.home))
                    if self.seen.get(key) != size:
                        self.seen[key] = size
                        lines.append(f"t={now} {key} {size}")
            if lines:
                with self.dest.open("a", encoding="utf-8") as handle:
                    handle.write(self.redacter.text("\n".join(lines) + "\n"))
            self.stop_at.wait(0.2)


class Notes:
    def __init__(self, path: Path, redacter: Redacter) -> None:
        self.path = path
        self.redacter = redacter
        self.path.write_text("", encoding="utf-8")

    def section(self, name: str) -> None:
        self.line(f"\n## {name}")

    def line(self, text: str) -> None:
        print(text, flush=True)
        with self.path.open("a", encoding="utf-8") as handle:
            handle.write(self.redacter.text(text) + "\n")


class Redacter:
    def __init__(self, work: Path, home: Path) -> None:
        self.pairs = tuple(
            (old, new)
            for old, new in (
                (str(work), "$WORK"),
                (str(home), "$VIBE_HOME"),
                (str(OUT), "$OUT"),
                (str(Path.home()), "$HOME"),
                (os.environ.get("GITHUB_WORKSPACE", ""), "$WORKSPACE"),
                (os.environ.get("RUNNER_TEMP", ""), "$RUNNER_TEMP"),
            )
            if old
        )

    def text(self, text: str) -> str:
        for old, new in self.pairs:
            text = text.replace(old, new)
        return text


if __name__ == "__main__":
    main()
