#!/usr/bin/env python3
"""A real run of each kind with scripted agents, then the client is walked through them. Pictures go to walk-out/."""

import base64, json, os, shutil, subprocess, sys, time, uuid

REPO = os.getcwd()
OUT = REPO + "/walk-out"
PROGRAM = REPO + "/packages/desktop/target/debug/vibest-desktop"
WORK = "/tmp/dg/wf/work"
SOCK = "/tmp/wf.sock"
FAILED = []


def sh(argv, cwd=REPO, check=True, timeout=120):
    done = subprocess.run(argv, cwd=cwd, capture_output=True, text=True, timeout=timeout)
    if check and done.returncode:
        raise RuntimeError(f"{argv}: {done.stdout}{done.stderr}")
    return done.stdout


def slot(*args, **kw):
    return sh(["bun", REPO + "/acceptance/src/main.ts", "exec", "wf", "repos/shop", *args], **kw)


def marker(command):
    return f"vbe-entry-run:{uuid.uuid4()}:{base64.b64encode(command.encode()).decode()}"


def until(what, ready, seconds=240):
    end = time.time() + seconds
    while time.time() < end:
        found = ready()
        if found:
            return found
        time.sleep(1)
    raise RuntimeError("timed out waiting for " + what)


def submit(value):
    return "vibest workflow submit '" + (value if isinstance(value, str) else json.dumps(value)) + "'"


def task(words, command):
    return json.dumps(words + "\n" + marker(command))


def review(pr, command, schema=True):
    options = {"title": f"Review #{pr}"}
    if schema:
        options["schema"] = {"type": "object"}
    words = f"Review pull request #{pr} of the shop. It is already merged. Change nothing."
    return f"agent({task(words, command)}, {json.dumps(options)})"


TABLE = """One bug in five pull requests.

| severity | pull request | file | line | what | how to see it |
| --- | --- | --- | --- | --- | --- |
| high | 1734 | apps/shop/src/checkout/total.ts | 571 | The total leaves out the discount when the basket has one item. | Put one item in the basket, add a code, look at the total. |
"""


def scripts():
    ok = [review(pr, submit({"pr": pr, "bugs": []})) for pr in (1728, 1730, 1731, 1732)]
    merge = f"agent({task('Merge the findings into one table.', 'cat <<EOF | vibest workflow submit -' + chr(10) + TABLE + 'EOF')}, {{\"title\": \"Merge findings\"}})"
    done = f"""// Review five merged layout pull requests
await Promise.all([{", ".join(ok)}])
return await {merge}
"""
    failed = f"""// Check the release branch
await {review(1740, submit({"pr": 1740, "bugs": []}))}
await {review(1741, "kill -9 $PPID")}
return "done"
"""
    running = f"""// Review four open pull requests
const broken = async () => {{ try {{ await {review(1751, "kill -9 $PPID")} }} catch {{}} }}
await Promise.all([{review(1749, submit({"pr": 1749, "bugs": []}))}, {review(1750, "sleep 1500")}, broken(), {review(1752, "sleep 1500")}])
return "done"
"""
    return {"done": done, "failed": failed, "running": running}


def world():
    sh(["bun", "acceptance/src/main.ts", "seed", "wf"], timeout=300)
    subprocess.Popen(
        ["bun", "-e", """import { Slot } from "./acceptance/src/slot.ts"
const slot = new Slot("wf")
await slot.liveModel()
await slot.start()
console.log("ready")
setInterval(() => {}, 1e9)"""],
        stdout=open("/tmp/wf-model.log", "w"),
        stderr=subprocess.STDOUT,
    )
    until("the slot", lambda: "ready" in open("/tmp/wf-model.log").read())
    opened = slot("vibest", "--harness", "pi", "--runtime", "hc", "--detach")
    creator = "ses_" + opened.split("ses_")[1][:26]
    time.sleep(8)
    for theme in ("light", "dark"):
        client(theme, "1280x800")
        overview(creator)
        pic(f"before-overview-{theme}")
    CLIENT.kill()
    project = next(
        p["projectId"] for p in json.loads(slot("vibest", "project", "ls"))["data"] if p["directory"].endswith("/shop")
    )
    folder = f"{WORK}/vibest/projects/{project}/sessions/{creator}/codemode"
    os.makedirs(folder, exist_ok=True)
    runs = {}
    for name, source in scripts().items():
        open(f"{folder}/{name}.js", "w").write(source)
        slot("vibest", "send", creator, "--", marker(f"vibest workflow run {name}.js"))

        def listed():
            data = json.loads(slot("vibest", "workflow", "ls", "--session", creator, "--full"))["data"]
            return next((r for r in data if r["workflowRunId"] not in runs.values()), None)

        runs[name] = until(f"the run of {name}", listed)["workflowRunId"]

        def settled():
            run = json.loads(slot("vibest", "workflow", "get", runs[name], "--full"))
            if name != "running":
                return run["status"] != "running" and run
            states = [s["status"] for s in run["steps"]]
            return "completed" in states and "failed" in states and run

        try:
            run = until(f"{name} to get there", settled)
        except RuntimeError as error:
            FAILED.append(str(error))
            run = json.loads(slot("vibest", "workflow", "get", runs[name], "--full"))
        json.dump(run, open(f"{OUT}/run-{name}.json", "w"), indent=1)
    open(f"{OUT}/sessions.json", "w").write(slot("vibest", "ls", "--stopped", check=False))
    return creator, runs


CLIENT = None


def rune(*args, check=False):
    done = subprocess.run(["rune", "inspect", *args], cwd=WORK, capture_output=True, text=True, timeout=60)
    if check and done.returncode:
        raise RuntimeError(done.stderr)
    return done.stdout or done.stderr


def idle(seconds=1.5):
    time.sleep(seconds)


def nodes():
    tree = json.loads(rune("tree", "--socket", SOCK, "--compact", check=True))
    stack = [tree["tree"]["accessibility"]]
    while stack:
        node = stack.pop()
        yield node
        stack.extend(reversed(node.get("children") or []))


def keys(prefix):
    return [n["key"] for n in nodes() if n.get("key") and n["key"].startswith(prefix)]


def send(event):
    out = rune("input", "--socket", SOCK, "--compact", json.dumps([event]))
    idle()
    return out


def tap(key):
    found = [k for k in keys("") if k == key or k.endswith("/" + key)]
    if not found:
        FAILED.append("nothing has the key " + key)
        return False
    send({"type": "tap", "key": found[0]})
    return True


def pic(name):
    said = rune("snap", "--socket", SOCK, name + ".png")
    if os.path.exists(f"{WORK}/{name}.png"):
        shutil.move(f"{WORK}/{name}.png", f"{OUT}/{name}.png")
    else:
        FAILED.append(f"no picture {name}: {said}")


def client(theme, size):
    global CLIENT
    if CLIENT:
        CLIENT.kill()
        sh(["pkill", "-P", str(CLIENT.pid)], check=False)
        sh(["fuser", "-k", PROGRAM], check=False)
        time.sleep(2)
    if os.path.exists(SOCK):
        os.remove(SOCK)
    folder = f"{WORK}/vibest/desktop"
    os.makedirs(folder, exist_ok=True)
    json.dump({"colorMode": theme}, open(folder + "/settings.json", "w"))
    if os.path.exists(folder + "/state.json"):
        os.remove(folder + "/state.json")
    CLIENT = subprocess.Popen(
        ["bun", "acceptance/src/main.ts", "exec", "wf", ".", PROGRAM, "--realtime", "--inspect-socket", SOCK,
         "--size", size, "--scale", "2"],
        stdout=open(f"{OUT}/client-{theme}-{size}.log", "w"),
        stderr=subprocess.STDOUT,
    )
    until("the client", lambda: os.path.exists(SOCK), 60)
    idle(6)


def overview(creator):
    """The conversation that started the runs, with Overview beside it."""
    tabs = lambda: [k for k in keys("") if "tab-session:" in k and k.endswith(creator)]
    if not tabs():
        for key in keys("project-"):
            if key.endswith("shop"):
                send({"type": "tap", "key": key})
    found = tabs()
    if found:
        send({"type": "tap", "key": found[0]})
    else:
        FAILED.append("no tab of the creator")
    if not keys("overview-"):
        send({"menu": "panel.toggle"})
    idle(2)


def open_run(creator, run):
    tap("workflow-back") if keys("workflow-back") else None
    overview(creator)
    return tap("overview-workflow-" + run)


def walk(creator, runs, theme):
    client(theme, "1280x800")
    overview(creator)
    pic(f"2-overview-{theme}")
    steps = lambda: keys("workflow-step-")
    for name, picture in (("running", "3-working"), ("done", "4-done"), ("failed", "6-failed")):
        if not open_run(creator, runs[name]):
            continue
        pic(f"{picture}-{theme}")
        found = steps()
        if name == "running":
            run = json.loads(slot("vibest", "workflow", "get", runs[name], "--full"))
            broken = next((s for s in run["steps"] if s["status"] == "failed"), None)
            if broken and tap("workflow-step-" + broken["workflowStepId"]):
                pic(f"5-step-failed-{theme}")
        elif found:
            send({"type": "tap", "key": found[0]})
            pic(f"{picture}-step-{theme}")
    open(f"{OUT}/tree-{theme}.json", "w").write(rune("tree", "--socket", SOCK, "--compact"))


def main():
    os.makedirs(OUT, exist_ok=True)
    os.makedirs("/tmp/wf-shots", exist_ok=True)
    creator, runs = world()
    walk(creator, runs, "light")
    walk(creator, runs, "dark")
    client("dark", "900x640")
    overview(creator)
    pic("narrow-overview-dark")
    if open_run(creator, runs["done"]):
        pic("narrow-done-dark")
    client("light", "900x640")
    if open_run(creator, runs["running"]):
        pic("narrow-working-light")
    client("dark", "1280x800")
    if open_run(creator, runs["running"]) and tap("workflow-stop"):
        pic("7-stop-asked-dark")
        tap("question-yes")
        idle(4)
        pic("7-stopped-dark")
        run = json.loads(slot("vibest", "workflow", "get", runs["running"], "--full"))
        if run["status"] != "stopped":
            FAILED.append("the run is " + run["status"] + " after Stop")
    if open_run(creator, runs["done"]):
        steps = keys("workflow-step-")
        tap(steps[0]) if not keys("workflow-agent-") else None
        if tap(keys("workflow-agent-")[0]) if keys("workflow-agent-") else FAILED.append("no way to the agent"):
            idle(4)
            pic("open-agent-dark")
    if CLIENT:
        CLIENT.kill()


try:
    main()
except Exception as error:
    import traceback
    traceback.print_exc()
    FAILED.append(repr(error))
finally:
    print("\n".join(FAILED) or "walked")
sys.exit(1 if FAILED else 0)
