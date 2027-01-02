#!/usr/bin/env python3
import json, sys, threading
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import record2 as r

WORK = Path.home() / "shop"


def tool(name, args):
    return {"kind": "tool", "name": name, "args": args}


def say(content, reasoning=None):
    return {"kind": "text", "content": content, "reasoning": reasoning}


class Model(r.Model):
    def answer(self, body):
        messages = [m for m in body.get("messages") or [] if not r.text_of(m).startswith("Attached media")]
        user = r.cue(messages)
        n = len(r.tools_after(messages))
        if "WALK_ERROR" in user:
            return 400, json.dumps({"error": {"message": "the scripted model is broken", "type": "invalid_request_error"}}), 0
        if "WALK_LIMIT" in user:
            return 429, json.dumps({"error": {"message": "usage limit reached", "type": "rate_limit_error"}}), 0
        if "WALK_TOOLS" in user:
            steps = [
                tool("Read", {"path": str(WORK / "stock.js")}),
                tool("Edit", {"path": str(WORK / "stock.js"), "old_string": "stock = 1", "new_string": "stock = 2"}),
                tool("Write", {"path": str(WORK / "notes.md"), "content": "Counted twice.\n"}),
                tool("Bash", {"command": "echo hello-from-kimi; sleep 1"}),
                tool("Grep", {"pattern": "stock", "path": str(WORK)}),
                tool("Read", {"path": str(WORK / "dot.png")}),
                tool("Write", {"path": str(WORK / "kept.js"), "content": "DENYME\n"}),
            ]
            return 200, steps[n] if n < len(steps) else say("The tools are done.", "All seven ran."), 0
        if "WALK_SLOW" in user:
            return 200, say("The slow one is done.") if n else tool("Bash", {"command": "sleep 25; echo slept"}), 0
        return 200, say("Answer to: " + user[-60:]), 0


Model().start()
threading.Event().wait()
