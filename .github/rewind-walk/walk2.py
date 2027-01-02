#!/usr/bin/env python3
"""Claude session.load and OpenCode revert.stage, each from its own plugin."""

import json
import os
import pty
import re
import select
import shutil
import signal
import sqlite3
import struct
import subprocess
import termios
import fcntl
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path("rewind-out").resolve()
HERE = Path(__file__).resolve().parent
ONE, TWO, THREE, NEW = "word-one", "word-two-old", "word-three", "word-two-new"
ANSI = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07|\x1b.")
KEY = "sk-ant-e2e-fake-0123456789abcdefghijklmnop"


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
                parts.append(str(part.get("text") or ""))
        return "\n".join(parts)
    return "" if content is None else str(content)


def user_texts(body: dict) -> list[str]:
    found = []
    for message in body.get("messages") or []:
        if isinstance(message, dict) and message.get("role") == "user":
            found.append(texts_of(message.get("content")))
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
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd, f"http://127.0.0.1:{httpd.server_address[1]}/v1"


class Term:
    def __init__(self, argv, env, cwd: Path):
        self.chunks = bytearray()
        self.out_dir = Path(".")
        self.master, slave = pty.openpty()
        fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 40, 120, 0, 0))
        self.proc = subprocess.Popen(argv, stdin=slave, stdout=slave, stderr=slave, env=env, cwd=cwd, start_new_session=True)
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
        return ANSI.sub("", self.chunks.decode("latin-1", "replace"))

    def send(self, data: str) -> None:
        os.write(self.master, data.encode())
        time.sleep(0.2)
        self.pump()

    def wait(self, predicate, timeout: float) -> bool:
        end = time.time() + timeout
        while time.time() < end:
            self.pump()
            if predicate():
                time.sleep(0.8)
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
            try:
                os.killpg(self.proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
        os.close(self.master)


def write_screen(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(text.splitlines()[-80:]))


def env_of(home: Path, extra: dict) -> dict:
    env = {k: v for k, v in os.environ.items() if k not in {"ANTHROPIC_API_KEY", "OPENAI_API_KEY", "XAI_API_KEY"}}
    env.update({"HOME": str(home), "TERM": "xterm-256color", "NO_COLOR": "1", **extra})
    return env


def clear_dialogs(term: Term) -> None:
    for _ in range(10):
        screen = term.screen()
        if "Bypass Permissions" in screen or "accept all responsibility" in screen:
            term.send("\x1b[B\r")
            time.sleep(0.8)
            continue
        if "use this API key" in screen:
            term.send("\x1b[A\r")
            time.sleep(0.8)
            continue
        if "text style" in screen or "Trust project folder" in screen:
            term.send("\r")
            time.sleep(0.8)
            continue
        return


def copy_jsonl(config: Path, dest: Path) -> list[str]:
    if dest.exists():
        shutil.rmtree(dest)
    dest.mkdir(parents=True)
    names = []
    for path in config.rglob("*.jsonl"):
        if path.stat().st_size > 2_000_000:
            continue
        target = dest / path.relative_to(config)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, target)
        names.append(str(path.relative_to(config)))
    return names


def active_users(path: Path) -> list[str]:
    rows = []
    for line in path.read_text(errors="replace").splitlines():
        try:
            rows.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    by_id = {}
    last = None
    for row in rows:
        uuid = row.get("uuid")
        if uuid:
            by_id[uuid] = row
            last = uuid
    seen = set()
    texts = []
    while last and last not in seen:
        seen.add(last)
        row = by_id.get(last) or {}
        if row.get("type") == "user":
            message = row.get("message") or {}
            texts.append(texts_of(message.get("content")))
        last = row.get("parentUuid") or row.get("logicalParentUuid")
    texts.reverse()
    return texts


def session_ids(directory: Path) -> list[str]:
    found = []
    for path in directory.rglob("*.jsonl"):
        for line in path.read_text(errors="replace").splitlines()[:5]:
            try:
                row = json.loads(line)
            except json.JSONDecodeError:
                continue
            if row.get("sessionId"):
                found.append(row["sessionId"])
                break
        found.append(path.name)
    return found


def run_claude(url: str, log: Log, out: Path) -> dict:
    home = (out / "home").resolve()
    config = home / ".claude"
    work = Path("/tmp/rewind-work/claude")
    if work.exists():
        shutil.rmtree(work)
    config.mkdir(parents=True)
    work.mkdir(parents=True)
    (work / "dropped.txt").write_text("before")
    state = {
        "hasCompletedOnboarding": True,
        "lastOnboardingVersion": "2.1.337",
        "theme": "dark",
        "customApiKeyResponses": {"approved": [KEY[-20:]], "rejected": []},
        "projects": {str(work.resolve()): {"hasTrustDialogAccepted": True}},
    }
    (config / ".claude.json").write_text(json.dumps(state))
    (home / ".claude.json").write_text(json.dumps(state))
    (config / "settings.json").write_text(
        json.dumps(
            {
                "theme": "dark",
                "disableAutoMode": "disable",
                "permissions": {"defaultMode": "default", "disableAutoMode": "disable"},
            }
        )
    )
    plugin = HERE / "claude-plugin"
    term = Term(
        ["claude", "--plugin-dir", str(plugin), "--dangerously-skip-permissions"],
        env_of(
            home,
            {
                "CLAUDE_CONFIG_DIR": str(config),
                "ANTHROPIC_BASE_URL": url,
                "ANTHROPIC_API_KEY": KEY,
                "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1",
            },
        ),
        work,
    )
    term.out_dir = out
    note = []
    try:
        term.wait(lambda: len(term.screen()) > 40, 40)
        clear_dialogs(term)
        term.wait(lambda: "Bypass Permissions" not in term.screen() and "text style" not in term.screen(), 20)
        for marker in (ONE, TWO, THREE):
            clear_dialogs(term)
            term.send(f"{marker}\r")
            if not term.wait(lambda m=marker: log.seen(m), 90):
                note.append(f"model never saw {marker}")
                write_screen(out / "screen-after.txt", term.screen())
                return {"proved": False, "note": "; ".join(note), "last_users": log.last_users()}
            if marker == TWO:
                (work / "dropped.txt").write_text("changed-on-second-turn")
        copy_jsonl(config, out / "jsonl-before")
        write_screen(out / "screen-before.txt", term.screen())
        term.send("/cut\r")
        if not term.wait(lambda: log.seen(NEW) or "cut-" in term.screen(), 90):
            note.append("cut did not reach the model")
        copy_jsonl(config, out / "jsonl-after")
        write_screen(out / "screen-after.txt", term.screen())
        shown = []
        for path in (out / "jsonl-after").rglob("*.jsonl"):
            shown.append({"file": path.name, "active": active_users(path)})
        last = log.last_users()
        blob = "\n".join(last)
        proved = NEW in blob and THREE not in blob and TWO not in blob and ONE in blob
        if not proved:
            note.append("last request still has the old turns")
        return {
            "proved": proved,
            "last_users": last,
            "note": "; ".join(note),
            "file": (work / "dropped.txt").read_text(),
            "ids_before": session_ids(out / "jsonl-before"),
            "ids_after": session_ids(out / "jsonl-after"),
            "reader": shown,
            "screen_has": "cut-done" in term.screen(),
        }
    finally:
        term.close()


def opencode_messages(db: Path) -> dict:
    if not db.exists():
        return {"missing": True}
    uri = f"file:{db}?mode=ro"
    try:
        con = sqlite3.connect(uri, uri=True)
    except sqlite3.Error as error:
        return {"error": str(error)}
    try:
        tables = [row[0] for row in con.execute("select name from sqlite_master where type='table'")]
        revert = None
        if "session_v2" in tables:
            revert = con.execute("select id, revert from session_v2").fetchall()
        messages = []
        if "session_message" in tables:
            messages = con.execute(
                "select id, type, seq from session_message order by seq"
            ).fetchall()
        return {"tables": tables, "revert": revert, "messages": messages[:40]}
    except sqlite3.Error as error:
        return {"error": str(error)}
    finally:
        con.close()


def run_opencode(url: str, log: Log, out: Path, keep: bool) -> dict:
    home = (out / "home").resolve()
    xdg = home / "xdg"
    work = Path("/tmp/rewind-work") / ("opencode-keep" if keep else "opencode-files")
    if work.exists():
        shutil.rmtree(work)
    for path in (home, work):
        path.mkdir(parents=True, exist_ok=True)
    for kind in ("config", "data", "state", "cache"):
        (xdg / kind).mkdir(parents=True)
    plugin_home = xdg / "config" / "opencode" / "plugins" / "walk"
    plugin_home.mkdir(parents=True)
    for name in ("plugin.toml", "init.js"):
        shutil.copy(HERE / "opencode-plugin" / name, plugin_home / name)
    config = home / "opencode.json"
    offered = {
        "capabilities": {"input": ["text"], "reasoning": {"supported": False}},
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
    (work / "dropped.txt").write_text("before")
    term = Term(
        ["opencode"],
        env_of(
            home,
            {
                "OPENCODE_CONFIG": str(config),
                "XDG_CONFIG_HOME": str(xdg / "config"),
                "XDG_DATA_HOME": str(xdg / "data"),
                "XDG_STATE_HOME": str(xdg / "state"),
                "XDG_CACHE_HOME": str(xdg / "cache"),
            },
        ),
        work,
    )
    term.out_dir = out
    note = []
    try:
        term.wait(lambda: "Ask anything" in term.screen(), 70)
        for marker in (ONE, TWO, THREE):
            term.send(f"{marker}\r")
            if not term.wait(lambda m=marker: log.seen(m), 90):
                note.append(f"model never saw {marker}")
                write_screen(out / "screen-after.txt", term.screen())
                return {"proved": False, "note": "; ".join(note), "last_users": log.last_users(), "files": keep}
            if marker == TWO:
                (work / "dropped.txt").write_text("changed-on-second-turn")
        db = xdg / "data" / "opencode" / "opencode.db"
        shutil.copy2(db, out / "db-before.sqlite") if db.exists() else None
        write_screen(out / "screen-before.txt", term.screen())
        term.send("/cut keep\r" if keep else "/cut\r")
        if not term.wait(lambda: log.seen(NEW) or "cut-" in term.screen(), 90):
            note.append("cut did not reach the model")
        if db.exists():
            shutil.copy2(db, out / "db-after.sqlite")
        write_screen(out / "screen-after.txt", term.screen())
        last = log.last_users()
        blob = "\n".join(last)
        proved = NEW in blob and THREE not in blob and TWO not in blob and ONE in blob
        if not proved:
            note.append("last request still has the old turns")
        return {
            "proved": proved,
            "files_flag": False if keep else "omitted",
            "file": (work / "dropped.txt").read_text() if (work / "dropped.txt").exists() else None,
            "last_users": last,
            "note": "; ".join(note),
            "db": opencode_messages(out / "db-after.sqlite") if (out / "db-after.sqlite").exists() else {},
            "screen_has": "cut-files" in term.screen() or "cut-keep" in term.screen() or "cut-" in term.screen(),
        }
    finally:
        term.close()
        subprocess.run(["pkill", "-f", "opencode.exe serve"], check=False)
        time.sleep(1)


def one(name: str, runner) -> dict:
    out = ROOT / name
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    log = Log(out / "requests.jsonl")
    httpd, url = serve(log)
    try:
        return runner(url, log, out)
    except Exception as error:
        (out / "error.txt").write_text(f"{type(error).__name__}: {error}")
        return {"proved": False, "note": f"{type(error).__name__}: {error}"}
    finally:
        httpd.shutdown()


def main() -> None:
    ROOT.mkdir(exist_ok=True)
    summary = {
        "claude": one("claude", run_claude),
        "opencode_files_omitted": one("opencode-files", lambda url, log, out: run_opencode(url, log, out, False)),
        "opencode_files_false": one("opencode-keep", lambda url, log, out: run_opencode(url, log, out, True)),
    }
    (ROOT / "summary.json").write_text(json.dumps(summary, indent=2, default=str))
    print(json.dumps(summary, indent=2, default=str)[:4000], flush=True)
    if not all(row.get("proved") for row in summary.values()):
        raise SystemExit(1)


if __name__ == "__main__":
    main()
