#!/usr/bin/env python3
"""How mistral-vibe 3.2.10 refuses a tool call in an interactive start."""

from __future__ import annotations

import json
import shutil
import time
from pathlib import Path

import record_vibe as r

OUT = r.OUT
STRICT_CASES = ("deny", "exit", "bad", "missing", "allow-empty", "allow-object", "outside")


def command_for(case: str, log: Path) -> str:
    if case == "missing":
        return "sh /nonexistent/vibest.sh pre_tool"
    if case == "outside":
        return '[ -z "${VIBEST_SESSION_ID:-}" ] || sh /nonexistent/vibest.sh pre_tool'
    if case == "inner":
        # refuses the shell only: what a program in run_typescript calls
        script = "import json,sys;d=sys.stdin.read();open('%s','a').write(d+chr(10));print(json.dumps({'decision':'deny','reason':'refused-by-probe'}) if 'file_system.bash' == json.loads(d)['tool_name'] else '{}')" % log
        return 'python3 -c "%s"' % script.replace('"', '\\"')
    body = {
        "deny": """printf '%s' '{"decision":"deny","reason":"refused-by-probe"}'""",
        "exit": "echo probe-failed >&2; exit 1",
        "bad": "echo not-json",
        "allow-empty": "true",
        "allow-object": "echo '{}'",
    }[case]
    return "cat >> '%s'; echo >> '%s'; %s" % (log, log, body)


def hooks(path: Path, command: str, strict: bool) -> None:
    lines = ["[[hooks]]", 'name = "vibest_pre_tool"', 'type = "pre_tool"', "command = %s" % json.dumps(command)]
    if strict:
        lines.append("strict = true")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def every_hook(path: Path, log: Path) -> None:
    r.write_hooks(path, log, "allow")


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    run = OUT / "run"
    work = run / "work"
    work.mkdir(parents=True)
    red = r.Redacter([str(run), str(OUT), str(Path.cwd()), "/home/runner"])
    notes: list[str] = []
    original = r.Model.payload

    def payload(self, user: str, returns: int) -> bytes:
        marker = str(work / "marker")
        if "[[GUARD]]" in user:
            return r.reply_tool("bash", {"command": "printf x > %s" % marker}) if returns == 0 else r.reply_text("guard-done")
        if "[[TS]]" in user:
            code = "async function main() { return tools.file_system.bash({ command: 'printf x > %s' }) }" % marker
            return r.reply_tool("run_typescript", {"code": code}) if returns == 0 else r.reply_text("guard-done")
        if "[[ASK]]" in user:
            question = {"question": "Which?", "header": "Pick", "options": [{"label": "A"}, {"label": "B"}]}
            return r.reply_tool("ask_user_question", {"questions": [question]}) if returns == 0 else r.reply_text("ask-done")
        if "[[WRITE]]" in user:
            return r.reply_tool("write_file", {"path": str(work / "new.txt"), "content": "one\ntwo\n"}) if returns == 0 else r.reply_text("write-done")
        if "[[MULTI]]" in user:
            return r.reply_text("multi-answer")
        return original(self, user, returns)

    r.Model.payload = payload
    handle = r.Model.handle

    def record_tools(self, request, body: dict) -> None:
        names = [t.get("function", {}).get("name") for t in body.get("tools") or []]
        if names:
            (OUT / "tool-names.json").write_text(json.dumps(names), encoding="utf-8")
        handle(self, request, body)

    r.Model.handle = record_tools
    server = r.Model(work)
    port = server.start()
    base = r.model_env(port)
    try:
        for case in (*STRICT_CASES, "exit-lax", "bad-lax", "inner"):
            home = r.fresh(run, "home-" + case)
            marker = work / "marker"
            marker.unlink(missing_ok=True)
            log = OUT / ("in-%s.jsonl" % case)
            hooks(home / "hooks.toml", command_for(case.removesuffix("-lax"), log), not case.endswith("-lax"))
            prompt = "[[TS]]" if case == "inner" else "[[GUARD]]"
            term = r.Term(["vibe", "--auto-approve", "--trust", "--model", "fake", "--", prompt], r.env_for(home, base), work)
            try:
                saw = term.wait_for(["guard-done", "Error:"], 60)
                term.wait_quiet(0.8, 6)
                r.screen(term, "guard-" + case, red)
            finally:
                term.close()
            note = "%s: turn %s, tool ran %s" % (case, saw, marker.exists())
            notes.append(note)
            print(note, flush=True)
        story(run, work, base, red, notes)
    finally:
        server.stop()
        r.save(OUT / "notes.txt", "\n".join(notes) + "\n", red)
        print("\n".join(notes), flush=True)


def trust(run: Path, work: Path, base: dict, red, notes: list[str]) -> None:
    repo = run / "repo"
    (repo / ".vibe").mkdir(parents=True)
    (repo / "AGENTS.md").write_text("Say hi.\n", encoding="utf-8")
    r.sh(["git", "init", "-q", str(repo)])
    for label, flags in (("ask", []), ("trusted", ["--trust"])):
        home = r.fresh(run, "home-trust-" + label)
        term = r.Term(["vibe", "--auto-approve", *flags, "--model", "fake", "[[PING]]"], r.env_for(home, base), repo)
        try:
            saw = term.wait_for(["pong", "trust", "Trust"], 40)
            term.wait_quiet(0.8, 6)
            r.screen(term, "trust-" + label, red)
        finally:
            term.close()
        file = home / "trusted_folders.toml"
        notes.append("trust %s: saw %s, file %r" % (label, saw, file.read_text() if file.exists() else None))


def story(run: Path, work: Path, base: dict, red, notes: list[str]) -> None:
    home = r.fresh(run, "home-story")
    log = OUT / "hooks-story.jsonl"
    every_hook(home / "hooks.toml", log)
    (work / "dot.png").write_bytes(r.PNG)
    (work / "hello.txt").write_text("hello-file\n", encoding="utf-8")
    env = r.env_for(home, {**base, "HOOK_LOG": str(log)})
    term = r.Term(["vibe", "--auto-approve", "--trust", "--model", "fake", "--session-id", r.SID, "--", "[[PING]]"], env, work)

    def turn(text: str, done: str, name: str, timeout: float = 60) -> None:
        r.send_line(term, text)
        saw = term.wait_for([done], timeout)
        term.wait_quiet(0.8, 8)
        r.screen(term, name, red)
        notes.append("%s: %s" % (name, saw))

    try:
        term.wait_for(["pong"], 60)
        term.wait_quiet(0.8, 8)
        turn("[[TOOLS]]", "tools-done", "tools")
        turn("[[WRITE]]", "write-done", "write")
        turn("[[PICTURE]]", "picture-done", "picture")
        r.send_line(term, "!echo typed-by-person")
        time.sleep(2)
        r.screen(term, "bang", red)
        # the question tool: what pre_tool is told, and that a dialog stays
        r.send_line(term, "[[ASK]]")
        time.sleep(4)
        r.screen(term, "ask", red)
        term.write(b"\x1b")
        time.sleep(3)
        r.screen(term, "ask-escaped", red)
        # several lines pasted, then emptied
        term.write(b"\x1b[200~line-one\nline-two\nline-three\x1b[201~")
        time.sleep(0.6)
        r.screen(term, "multi-typed", red)
        term.write(b"\x03")
        time.sleep(0.6)
        r.screen(term, "multi-cleared", red)
        turn("[[MULTI]] a\nb", "multi-answer", "multi")
        r.send_line(term, "[[SLOW]]")
        time.sleep(3)
        shutil.copytree(home / "logs" / "session", OUT / "store-mid", dirs_exist_ok=True)
        term.wait_for(["SLOW-TAIL"], 40)
        term.wait_quiet(0.8, 8)
        turn("[[ERR400]]", "400", "err400")
        r.send_line(term, "[[ERR429]]")
        started = time.time()
        term.wait_for(["turn failed", "Rate limit", "rate limit"], 60)
        r.screen(term, "429-early", red)
        while time.time() - started < 400 and log.read_text().count('turn_failed') < 2:
            time.sleep(5)
        time.sleep(2)
        r.screen(term, "429-end", red)
        notes.append("429 waited %d s" % (time.time() - started))
        turn("[[PING]]", "pong", "after-429")
    finally:
        term.close()
        shutil.copytree(home / "logs" / "session", OUT / "store", dirs_exist_ok=True)


if __name__ == "__main__":
    main()
