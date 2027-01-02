#!/usr/bin/env python3
"""One more look before the integration: a plugin entry in plugins/installed.json, and the tools the reader maps."""

import json, os, re, sys, time, threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import record2 as r

OUT, WORK, HOME = r.OUT, r.WORK, r.HOME
PLUGIN = OUT / "plugin"
OTHER = OUT / "other-plugin"
EVENTS = ["PreToolUse", "Stop", "StopFailure", "Interrupt", "SessionStart", "UserPromptSubmit", "PostToolUse"]
HOOK = """#!/bin/sh
input=$(cat)
printf '%s\\n' "{\\"who\\":\\"$1\\",\\"vibest\\":\\"$VIBEST_SESSION_ID\\",\\"pwd\\":\\"$PWD\\",\\"in\\":$input}" >>"$HOOK_LOG"
case "$input" in *'PreToolUse'*DENYME*) echo 'refused by vibest probe' >&2; exit 2 ;; esac
exit 0
"""


def last_tool(messages):
    done = r.tools_after(messages)
    return r.text_of(done[-1]) if done else ""


def tool(name, args):
    return {"kind": "tool", "name": name, "args": args}


def say(content, reasoning=None):
    return {"kind": "text", "content": content, "reasoning": reasoning}


class Model(r.Model):
    def answer(self, body):
        messages = body.get("messages") or []
        user = r.cue(messages)
        done = r.tools_after(messages)
        n = len(done)
        note = str(WORK / "note.txt")
        if "ERR-400" in user:
            return 400, json.dumps({"error": {"message": "bad model request", "type": "invalid_request_error"}}), 0
        if "ERR-429" in user:
            return 429, json.dumps({"error": {"message": "usage limit reached", "type": "rate_limit_error"}}), 0
        if "CASE-TOOLS" in user:
            steps = [
                tool("Bash", {"command": "printf shell-ok; sleep 1"}),
                tool("Read", {"path": note}),
                tool("Edit", {"path": note, "old_string": "read-me", "new_string": "edited\nok"}),
                tool("Write", {"path": str(WORK / "made.txt"), "content": "one\ntwo\n"}),
                tool("Grep", {"pattern": "two", "path": str(WORK)}),
                tool("Glob", {"pattern": "*.txt", "path": str(WORK)}),
                tool("Read", {"path": str(WORK / "dot.png")}),
                tool("Bash", {"command": "exit 3"}),
                tool("Bash", {"command": "echo DENYME"}),
                tool("TodoList", {"todos": [{"title": "one", "status": "done"}]}),
                tool("AskUserQuestion", {"questions": [{"question": "Which color?", "header": "Color", "options": [{"label": "Blue", "description": "b"}, {"label": "Red", "description": "r"}]}]}),
                tool("Agent", {"description": "a helper", "prompt": "CASE-SUB"}),
            ]
            return 200, steps[n] if n < len(steps) else say("tools-done", "hidden-thought"), 0
        if "CASE-PLAN" in user:
            found = re.search(r"(/[^\s\\\"'`]+plans?/[^\s\\\"'`]+\.md)", json.dumps(messages))
            path = found.group(1) if found else str(WORK / "plan.md")
            if n == 0:
                return 200, tool("Write", {"path": path, "content": "# The plan\n\nDo one thing.\n"}), 0
            if n == 1:
                return 200, tool("ExitPlanMode", {}), 0
            return 200, say("plan-done"), 0
        if "CASE-SUB" in user:
            return 200, say("sub-done " + "and it wrote a long enough summary of what it found. " * 8), 0
        if "CASE-SLEEP" in user:
            return 200, say("sleep-done") if n else tool("Bash", {"command": "sleep 15"}), 0
        if "SLOW" in user:
            return 200, say("slow-done"), 8
        if "summar" in user.lower() or "compact" in user.lower():
            return 200, say("the summary"), 0
        return 200, say("reply-to " + user[:40], "hidden-thought"), 0


def entry(ident, root):
    return {"id": ident, "root": str(root), "source": "local-path", "enabled": True, "installedAt": "2027-01-02T00:00:00.000Z"}


def plugin(folder, name, who):
    folder.mkdir()
    (folder / "hook.sh").write_text(HOOK)
    (folder / "kimi.plugin.json").write_text(json.dumps({"name": name, "version": "1.0.0", "hooks": [{"event": e, "command": "sh '%s/hook.sh' %s" % (folder, who), "timeout": 20} for e in EVENTS]}))


def rendered(term):
    import pyte

    screen = pyte.Screen(100, 36)
    stream = pyte.ByteStream(screen)
    with term.lock:
        stream.feed(bytes(term.buf))
    return "\n".join(line.rstrip() for line in screen.display)


r.screen = lambda term, name: r.save("screens/%s.txt" % name, rendered(term))


def keys(term, data, wait=1.0):
    term.write(data)
    time.sleep(wait)


def keep(term, home, name):
    r.screen(term, name)
    r.save("wire/%s.hooks.jsonl" % name, r.hook_text(home))
    for i, path in enumerate(r.wires(home)):
        r.save("wire/%s.%d.jsonl" % (name, i), path.read_text(errors="replace"))


def run(name, body, extra=None, argv=()):
    home = HOME / name
    (home / "plugins").mkdir(parents=True, exist_ok=True)
    (home / "plugins" / "installed.json").write_text(json.dumps({"version": 1, "plugins": [entry("somebody", OTHER), entry("vibest", PLUGIN)]}, indent=2))
    env = r.env_base(home, {"VIBEST_SESSION_ID": "ses_probe", **(extra or {})})
    term = r.Term([r.kimi_bin(), "--auto", *argv], env, WORK)
    ready = term.wait_for("Welcome to Kimi Code", 50)
    time.sleep(2)
    r.screen(term, name + "-start")
    r.log("%s ready %s" % (name, ready))
    try:
        body(term, home)
    finally:
        keep(term, home, name)
        r.save("%s.listing.txt" % name, "\n".join(str(p.relative_to(home)) for p in sorted(home.rglob("*")) if "cache" not in p.parts and "bin" not in p.parts))
        r.save("%s.installed.json" % name, (home / "plugins" / "installed.json").read_text())
        term.close()


def send(term, text, needle, timeout=40):
    r.send_line(term, text)
    seen = term.wait_for(needle, timeout)
    time.sleep(1.5)
    r.log("%s -> %s %s" % (text[:30], needle, seen))


def tools(term, home):
    send(term, "CASE-TOOLS", "tools-done", 60)


def typed(term, home):
    send(term, "!printf typed-by-the-person", "typed-by-the-person", 20)
    send(term, "!echo DENYME", "DENYME", 10)
    r.screen(term, "bang")
    send(term, "AFTER-BANG", "reply-to")
    send(term, "/compact", "the summary", 30)
    r.screen(term, "compact")
    r.send_line(term, "line one SLOW\nline two\nline three")
    time.sleep(2)
    keys(term, b"\x1b", 2)
    r.screen(term, "stopped-restored")
    for _ in range(3):
        keys(term, b"\x15", 0.3)
    r.screen(term, "after-3-ctrl-u")
    for _ in range(8):
        keys(term, b"\x15", 0.2)
    r.screen(term, "after-11-ctrl-u")
    send(term, "NEXT-ONE", "reply-to")
    keys(term, b"\x1b[200~draft a\ndraft b\ndraft c\x1b[201~", 0.5)
    for _ in range(10):
        keys(term, b"\x15", 0.2)
    r.screen(term, "draft-after-ctrl-u")
    keys(term, b"\x15", 1)
    r.screen(term, "empty-after-ctrl-u")
    r.send_line(term, "SLOW-A")
    time.sleep(2)
    r.send_line(term, "SECOND-WHILE-BUSY")
    time.sleep(1)
    r.screen(term, "queued")
    keys(term, b"\x13", 1)
    r.screen(term, "after-ctrl-s")
    term.wait_for("slow-done", 30)
    time.sleep(8)
    r.screen(term, "steered")
    r.send_line(term, "CASE-SLEEP")
    time.sleep(3)
    r.send_line(term, "QUEUED-THEN-STOP")
    time.sleep(1)
    keys(term, b"\x1b", 3)
    r.screen(term, "esc-with-queued")


def plan(term, home):
    r.send_line(term, "/plan")
    time.sleep(3)
    r.screen(term, "plan-on")
    r.send_line(term, "CASE-PLAN")
    time.sleep(12)
    r.screen(term, "plan-review")
    keep(term, home, "plan-waiting")
    keys(term, b"\r", 5)
    r.screen(term, "plan-after-enter")


def errors(term, home):
    send(term, "ERR-400", "bad model request", 30)
    send(term, "ERR-429", "rate_limit]", 40)
    send(term, "LAST-WORDS", "reply-to")


def main():
    r.prepare()
    plugin(PLUGIN, "vibest", "vibest")
    plugin(OTHER, "somebody", "somebody")
    model = Model()
    model.start()
    try:
        run("tools", tools)
        run("typed", typed)
        run("plan", plan)
        run("errors", errors, {"KIMI_LOOP_MAX_ATTEMPTS_PER_STEP": "2"})
        ids = [p.parts[-4] for p in r.wires(HOME / "tools")]
        if ids:
            run("tools", lambda term, home: send(term, "AFTER-RESUME", "reply-to"), argv=("-S", ids[0]))
        env = r.env_base(HOME / "tools")
        import subprocess
        for cmd in (["provider", "list"], ["--version"]):
            out = subprocess.run([r.kimi_bin(), *cmd], env=env, capture_output=True, text=True, timeout=60)
            r.save("%s.txt" % "-".join(cmd).strip("-"), out.stdout + out.stderr)
        for path in (HOME / "tools").rglob("media/*"):
            r.save("media.txt", "%s %d" % (path.relative_to(HOME / "tools"), path.stat().st_size))
    finally:
        with model.lock:
            r.save("model.jsonl", "".join(json.dumps(row) + "\n" for row in model.requests))
        model.server.shutdown()


main()
