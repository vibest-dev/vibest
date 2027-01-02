#!/bin/bash
# One hook invocation: append the raw payload, then print a decision.
event=${1:-unknown}
mode=allow
if [[ -n ${HOOK_MODE:-} && -f $HOOK_MODE ]]; then
  mode=$(head -1 "$HOOK_MODE")
fi
python3 - "$event" "$mode" 3<&0 << 'PY'
import json, os, sys, time
event, mode = sys.argv[1], sys.argv[2]
raw = os.fdopen(3).read()
with open(os.environ["HOOK_LOG"], "a") as handle:
    handle.write(json.dumps({"t": time.time(), "event": event, "mode": mode, "raw": raw}, ensure_ascii=False) + "\n")
try:
    body = json.loads(raw) if raw.strip() else {}
except Exception:
    body = {}
tool = str(body.get("toolName") or body.get("tool_name") or "")
def emit(obj, code=0):
    sys.stdout.write(json.dumps(obj))
    raise SystemExit(code)
if event == "preToolUse":
    if mode == "slow":
        time.sleep(10)
        emit({"permissionDecision": "deny", "permissionDecisionReason": "too late"})
    if mode == "answer" and tool == "ask_user":
        emit({"permissionDecision": "deny", "permissionDecisionReason": "The person answered: Blue"})
    if mode == "fail":
        emit({"permissionDecision": "allow"}, 2)
    if mode == "deny":
        emit({"permissionDecision": "deny", "permissionDecisionReason": "recorded denial"}, 0)
    emit({"permissionDecision": "allow"})
if event == "permissionRequest":
    if mode == "deny":
        emit({"behavior": "deny", "message": "recorded denial"})
    emit({"behavior": "allow"})
emit({})
PY