#!/usr/bin/env python3
"""Drive Claude Code, Pi, OpenCode and Grok on a fake model and edit an earlier message.

The reply bytes match e2e/src/fake-model.ts reply() (OpenAI chat chunks) and the
Anthropic messages stream Claude sends. Nothing here signs in.
"""

import json
import os
import pty
import re
import select
import shutil
import signal
import struct
import subprocess
import termios
import fcntl
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path("rewind-out").resolve()
ONE, TWO, THREE, NEW = "word-one", "word-two-old", "word-three", "word-two-new"
ANSI = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07|\x1b.")


def openai_reply(text: str) -> bytes:
    def chunk(obj):
        body = {"id": "x", "object": "chat.completion.chunk", "created": 1, "model": "m", **obj}
        return f"data: {json.dumps(body)}\n\n".encode()

    return (
        chunk({"choices": [{"index": 0, "delta": {"role": "assistant", "content": text}, "finish_reason": None}]})
        + chunk(
            {
                "choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}],
                "usage": {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2},
            }
        )
        + b"data: [DONE]\n\n"
    )


def anthropic_reply(text: str) -> bytes:
    events = [
        (
            "message_start",
            {
                "type": "message_start",
                "message": {
                    "id": "m",
                    "type": "message",
                    "role": "assistant",
                    "content": [],
                    "model": "m",
                    "stop_reason": None,
                    "usage": {"input_tokens": 1, "output_tokens": 1},
                },
            },
        ),
        ("content_block_start", {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}}),
        ("content_block_delta", {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": text}}),
        ("content_block_stop", {"type": "content_block_stop", "index": 0}),
        ("message_delta", {"type": "message_delta", "delta": {"stop_reason": "end_turn"}, "usage": {"output_tokens": 1}}),
        ("message_stop", {"type": "message_stop"}),
    ]
    return b"".join(f"event: {name}\ndata: {json.dumps(payload)}\n\n".encode() for name, payload in events)


def texts_of(content) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for part in content:
            if isinstance(part, dict):
                parts.append(str(part.get("text") or part.get("content") or ""))
            else:
                parts.append(str(part))
        return "\n".join(parts)
    return "" if content is None else str(content)


def user_texts(body: dict) -> list[str]:
    found = []
    for message in body.get("messages") or []:
        if isinstance(message, dict) and message.get("role") == "user":
            found.append(texts_of(message.get("content")))
    prompt = body.get("prompt")
    if isinstance(prompt, str):
        found.append(prompt)
    return found


class Log:
    def __init__(self, path: Path):
        self.path = path
        self.rows = []
        self.lock = threading.Lock()
        path.parent.mkdir(parents=True, exist_ok=True)

    def add(self, row: dict) -> None:
        with self.lock:
            self.rows.append(row)
            with self.path.open("a") as handle:
                handle.write(json.dumps(row) + "\n")

    def seen(self, marker: str) -> bool:
        with self.lock:
            return any(marker in text for row in self.rows for text in row["users"])

    def last_users(self) -> list[str]:
        with self.lock:
            return [] if not self.rows else list(self.rows[-1]["users"])


def serve(log: Log):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *args):
            return

        def do_GET(self):
            body = json.dumps({"object": "list", "data": [{"id": "m"}]}).encode()
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_POST(self):
            raw = self.rfile.read(int(self.headers.get("content-length") or 0))
            try:
                body = json.loads(raw.decode() or "{}")
            except json.JSONDecodeError:
                body = {}
            users = user_texts(body if isinstance(body, dict) else {})
            joined = "\n".join(users)
            if NEW in joined:
                answer = "saw-new"
            elif THREE in joined:
                answer = "saw-three"
            elif TWO in joined:
                answer = "saw-two"
            elif ONE in joined:
                answer = "saw-one"
            else:
                answer = "saw-other"
            log.add({"path": self.path, "users": users, "answer": answer})
            anthropic = self.path.rstrip("/").endswith("/messages")
            payload = anthropic_reply(answer) if anthropic else openai_reply(answer)
            self.send_response(200)
            self.send_header("content-type", "text/event-stream")
            self.send_header("content-length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    return httpd, f"http://127.0.0.1:{httpd.server_address[1]}/v1"


class Term:
    def __init__(self, argv, env, cwd: Path):
        self.chunks = bytearray()
        self.master, slave = pty.openpty()
        fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))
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

    def pump(self) -> None:
        while True:
            ready, _, _ = select.select([self.master], [], [], 0.2)
            if not ready:
                return
            try:
                data = os.read(self.master, 65536)
            except OSError:
                return
            if not data:
                return
            self.chunks.extend(data)

    def screen(self) -> str:
        text = self.chunks.decode("latin-1", "replace")
        return ANSI.sub("", text)

    def send(self, data: str) -> None:
        os.write(self.master, data.encode())
        time.sleep(0.15)
        self.pump()

    def wait(self, predicate, timeout: float) -> bool:
        end = time.time() + timeout
        while time.time() < end:
            self.pump()
            if predicate():
                time.sleep(1.0)
                self.pump()
                return True
        return False

    def close(self) -> None:
        try:
            os.killpg(self.proc.pid, signal.SIGTERM)
        except ProcessLookupError:
            pass
        try:
            self.proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            os.killpg(self.proc.pid, signal.SIGKILL)
        os.close(self.master)


def snapshot(src: Path, dest: Path) -> None:
    if dest.exists():
        shutil.rmtree(dest)
    if not src.exists():
        dest.mkdir(parents=True)
        return
    shutil.copytree(src, dest, symlinks=True, ignore=shutil.ignore_patterns("node_modules", ".cache"))


def write_screen(path: Path, text: str) -> None:
    path.write_text("\n".join(text.splitlines()[-80:]))


def base_env(home: Path, extra: dict) -> dict:
    env = {k: v for k, v in os.environ.items() if k not in {"ANTHROPIC_API_KEY", "OPENAI_API_KEY", "XAI_API_KEY"}}
    env.update({"HOME": str(home.resolve()), "TERM": "xterm-256color", "NO_COLOR": "1", **extra})
    return env


def answer_gates(term: "Term") -> None:
    for _ in range(8):
        screen = term.screen()
        if "Trust project folder" in screen or "Choose the text style" in screen or "text style that looks best" in screen:
            term.send("\r")
            time.sleep(0.8)
            continue
        if "use this API key" in screen:
            term.send("\x1b[A\r")
            time.sleep(0.8)
            continue
        return


def pi_extension(path: Path) -> None:
    path.write_text(
        """
export default function (pi) {
  pi.registerCommand("cut", {
    description: "Move the leaf to just before the second user message",
    handler: async (_args, ctx) => {
      const users = ctx.sessionManager.getEntries().filter((entry) => entry.type === "message" && entry.message.role === "user")
      const second = users[1]
      if (!second || !second.parentId) {
        ctx.ui.notify("cut-missing", "error")
        return
      }
      await ctx.navigateTree(second.parentId)
      ctx.ui.notify("cut-done", "info")
    },
  })
}
""".lstrip()
    )


def run_pi(url: str, log: Log, out: Path) -> dict:
    home = (out / "home").resolve()
    agent = home / "pi-agent"
    work = Path("/tmp/rewind-work/pi")
    home.mkdir(parents=True)
    agent.mkdir()
    work.mkdir(parents=True)
    (agent / "settings.json").write_text(json.dumps({"defaultProvider": "fake", "defaultModel": "m"}))
    (agent / "models.json").write_text(
        json.dumps(
            {
                "providers": {
                    "fake": {
                        "baseUrl": url,
                        "apiKey": "fake",
                        "api": "openai-completions",
                        "models": [{"id": "m", "contextWindow": 100000, "maxTokens": 1000}],
                    }
                }
            }
        )
    )
    (agent / "trust.json").write_text(json.dumps({str(work.resolve()): True}))
    extension = (out / "cut.mjs").resolve()
    pi_extension(extension)
    term = Term(
        ["pi", "-e", str(extension), "--provider", "fake", "--model", "m"],
        base_env(home, {"PI_CODING_AGENT_DIR": str(agent)}),
        work,
    )
    return drive(term, log, out, agent, pi_cut)


def pi_cut(term: Term) -> None:
    term.send("/cut\r")
    term.wait(lambda: "cut-done" in term.screen() or "Navigated" in term.screen() or "cut-missing" in term.screen(), 20)
    term.send(f"{NEW}\r")


def run_opencode(url: str, log: Log, out: Path) -> dict:
    home = (out / "home").resolve()
    xdg = home / "xdg"
    work = Path("/tmp/rewind-work/opencode")
    for path in (home, xdg, work):
        path.mkdir(parents=True, exist_ok=True)
    config = home / "opencode.json"
    offered = {
        "capabilities": {"input": ["text", "image"], "reasoning": {"supported": True, "effort": ["low", "high"]}},
        "limit": {"context": 100000, "output": 1000},
    }
    config.write_text(
        json.dumps(
            {
                "providers": {
                    "fake": {
                        "name": "Fake",
                        "package": "@opencode/ai/providers/openai-compatible",
                        "settings": {"baseURL": url, "apiKey": "fake"},
                        "models": {"m": {"name": "M", **offered}},
                    }
                },
                "model": "fake/m",
            }
        )
    )
    env = base_env(
        home,
        {
            "OPENCODE_CONFIG": str(config),
            "XDG_CONFIG_HOME": str(xdg / "config"),
            "XDG_DATA_HOME": str(xdg / "data"),
            "XDG_STATE_HOME": str(xdg / "state"),
            "XDG_CACHE_HOME": str(xdg / "cache"),
        },
    )
    for kind in ("config", "data", "state", "cache"):
        (xdg / kind).mkdir()
    term = Term(["opencode"], env, work)
    return drive(term, log, out, xdg / "data", opencode_cut)


def opencode_cut(term: Term) -> None:
    # /undo always takes the last prompt. Twice, with the box cleared between, lands before the second.
    term.send("/undo\r")
    time.sleep(1.5)
    term.pump()
    term.send("\x15")
    term.send("/undo\r")
    time.sleep(1.5)
    term.pump()
    term.send("\x15")
    term.send(f"{NEW}\r")


def run_claude(url: str, log: Log, out: Path) -> dict:
    home = (out / "home").resolve()
    config = home / ".claude"
    work = Path("/tmp/rewind-work/claude")
    config.mkdir(parents=True)
    work.mkdir(parents=True)
    key = "sk-ant-e2e-fake-0123456789abcdefghijklmnop"
    state = {
        "hasCompletedOnboarding": True,
        "lastOnboardingVersion": "2.1.337",
        "customApiKeyResponses": {"approved": [key[-20:]], "rejected": []},
        "projects": {str(work.resolve()): {"hasTrustDialogAccepted": True}},
    }
    (config / ".claude.json").write_text(json.dumps(state))
    (home / ".claude.json").write_text(json.dumps(state))
    (config / "settings.json").write_text(
        json.dumps({"theme": "dark", "disableAutoMode": "disable", "permissions": {"defaultMode": "bypassPermissions", "disableAutoMode": "disable"}})
    )
    env = base_env(
        home,
        {
            "CLAUDE_CONFIG_DIR": str(config),
            "ANTHROPIC_BASE_URL": url,
            "ANTHROPIC_API_KEY": key,
            "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
        },
    )
    term = Term(["claude", "--dangerously-skip-permissions"], env, work)
    return drive(term, log, out, config, claude_cut)


def claude_cut(term: Term) -> None:
    # The only control on the running program is the picker. The screen files show which row was lit.
    term.send("\x1b\x1b")
    time.sleep(1.5)
    term.pump()
    write_screen(term.out_dir / "screen-picker.txt", term.screen())
    term.send("\x1b[B")
    time.sleep(0.4)
    term.pump()
    term.send("\r")
    time.sleep(1.2)
    term.pump()
    write_screen(term.out_dir / "screen-picker-chosen.txt", term.screen())
    term.send("\r")
    time.sleep(1.0)
    term.pump()
    term.send("\x15")
    term.send(f"{NEW}\r")


def run_grok(url: str, log: Log, out: Path) -> dict:
    home = (out / "home").resolve()
    grok_home = home / ".grok"
    work = Path("/tmp/rewind-work/grok")
    grok_home.mkdir(parents=True)
    work.mkdir(parents=True)
    (grok_home / "config.toml").write_text(
        f"""
[auth]
preferred_method = "api_key"

[models]
default = "fake"

[model.fake]
model = "m"
base_url = "{url}"
name = "fake"
api_key = "fake"
api_backend = "chat_completions"
context_window = 32000
max_completion_tokens = 200

[ui]
confirm_before_rewind = false
""".lstrip()
    )
    term = Term(["grok", "--no-leader", "--trust", "-m", "fake"], base_env(home, {"XAI_API_KEY": "fake"}), work)
    return drive(term, log, out, grok_home, grok_cut)


def grok_cut(term: Term) -> None:
    term.send("/rewind\r")
    time.sleep(1.5)
    term.pump()
    write_screen(term.out_dir / "screen-picker.txt", term.screen())
    term.send("\x1b[B")
    time.sleep(0.4)
    term.pump()
    term.send("\r")
    time.sleep(1.2)
    term.pump()
    write_screen(term.out_dir / "screen-picker-chosen.txt", term.screen())
    term.send("\x15")
    term.send(f"{NEW}\r")


def drive(term: Term, log: Log, out: Path, store: Path, cut) -> dict:
    term.out_dir = out
    note = []
    try:
        ready = term.wait(lambda: len(term.screen()) > 20, 45)
        if not ready:
            note.append("no screen after start")
        answer_gates(term)
        for marker in (ONE, TWO, THREE):
            term.send(f"{marker}\r")
            if not term.wait(lambda m=marker: log.seen(m), 90):
                note.append(f"model never saw {marker}")
                break
        else:
            snapshot(store, out / "store-before")
            write_screen(out / "screen-before.txt", term.screen())
            before = len(log.rows)
            cut(term)
            if not term.wait(lambda: log.seen(NEW), 90):
                note.append("model never saw the rewritten second message")
            snapshot(store, out / "store-after")
            write_screen(out / "screen-after.txt", term.screen())
            last = log.last_users()
            blob = "\n".join(last)
            proved = NEW in blob and THREE not in blob and TWO not in blob and ONE in blob
            if not proved:
                note.append(f"last request users do not show the cut: {blob[:500]}")
            return {"proved": proved, "requests_after_cut": len(log.rows) - before, "last_users": last, "note": "; ".join(note)}
        write_screen(out / "screen-after.txt", term.screen())
        return {"proved": False, "last_users": log.last_users(), "note": "; ".join(note)}
    finally:
        term.close()


def main() -> None:
    ROOT.mkdir(exist_ok=True)
    summary = {}
    runners = {"pi": run_pi, "opencode": run_opencode, "claude": run_claude, "grok": run_grok}
    for name, runner in runners.items():
        out = ROOT / name
        out.mkdir()
        log = Log(out / "requests.jsonl")
        httpd, url = serve(log)
        try:
            summary[name] = runner(url, log, out)
        except Exception as error:
            summary[name] = {"proved": False, "note": f"{type(error).__name__}: {error}"}
            (out / "error.txt").write_text(summary[name]["note"])
        finally:
            httpd.shutdown()
        print(name, json.dumps(summary[name])[:400], flush=True)
    (ROOT / "summary.json").write_text(json.dumps(summary, indent=2))
    if not all(row.get("proved") for row in summary.values()):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
