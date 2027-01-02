import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import time
from pathlib import Path

import record_vibe as r

OUT = Path(os.environ["OUT"])


def steps(user: str, done: int):
    shop = Path.home() / "shop"
    call = r.reply_tool
    plan = {
        "WALK_TOOLS": [
            ("bash", {"command": "cat stock.js; echo hello-from-vibe"}),
            ("edit", {"file_path": str(shop / "stock.js"), "old_string": "stock = 1", "new_string": "stock = 2"}),
            ("write_file", {"path": str(shop / "notes.md"), "content": "Counted twice.\n"}),
            ("read_file", {"path": str(shop / "dot.png")}),
        ],
        "WALK_REFUSE": [("write_file", {"path": str(shop / "secret.md"), "content": "no\n"})],
        "WALK_INNER": [("run_typescript", {"code": "async function main() { return tools.file_system.write_file({ path: '%s', content: 'no' }) }" % (shop / "secret.md")})],
        "WALK_ASK": [("ask_user_question", {"questions": [{"question": "Which one?", "header": "Pick", "options": [{"label": "A"}, {"label": "B"}]}]})],
        "WALK_SLOW": [("bash", {"command": "sleep 25; echo slept"})],
        "WALK_EXIT": [("bash", {"command": "echo before-exit; exit 1"})],
        "WALK_OVER": [("write_file", {"path": str(shop / "notes.md"), "content": "Counted twice.\nAnd again.\n"})],
    }
    for marker, calls in plan.items():
        if marker in user:
            return call(*calls[done]) if done < len(calls) else r.reply_text("%s is done." % marker, "I looked first.")
    return r.reply_text("Answer to: %s" % user[-60:], "I thought about it.")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        return

    def do_GET(self):
        r.send_json(self, 200, {"object": "list", "data": [{"id": "fake-1", "object": "model"}]})

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length") or 0)) or b"{}")
        user = r.last_user(body)
        with (OUT / "model.jsonl").open("a") as log:
            log.write(json.dumps({"t": time.time(), "last": user[-300:], "tail": (body.get("messages") or [])[-1:]})[:3000] + "\n")
        if "WALK_ERROR" in user:
            return r.send_json(self, 400, {"error": {"message": "the scripted model is broken", "type": "invalid_request_error"}})
        if "WALK_LIMIT" in user:
            return r.send_json(self, 429, {"error": {"message": "Rate limit reached.", "type": "rate_limit_error"}}, {"Retry-After": "60"})
        try:
            if "WALK_ASK" in user and r.tool_returns(body, user):
                time.sleep(8)
            if "WALK_HOLD" in user:
                time.sleep(20)
            payload = steps(user, r.tool_returns(body, user))
            if not body.get("stream", True):
                return r.send_json(self, 200, {"id": "x", "object": "chat.completion", "model": "fake-1", "choices": [{"index": 0, "message": {"role": "assistant", "content": "ok"}, "finish_reason": "stop"}], "usage": r.usage()})
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.end_headers()
            self.wfile.write(payload)
        except OSError:
            pass


ThreadingHTTPServer(("127.0.0.1", 8931), Handler).serve_forever()
