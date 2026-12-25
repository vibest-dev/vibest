import fcntl, glob, json, os, pty, re, select, signal, sqlite3, struct, subprocess, sys, termios, threading, time

import pyte

OUT = "/tmp/walk"
HOME = os.environ["HOME"]
TRIAL = "/tmp/vibest-folder-trial"
NOTES = TRIAL + "/notes"
ROWS, COLS = 50, 150
begin = time.time()


def now():
    return "%6.1fs" % (time.time() - begin)


def save(name, text):
    with open(OUT + "/" + name, "a") as f:
        f.write(text.rstrip() + "\n")


def note(text):
    print(now(), text, flush=True)
    save("01-walk.txt", now() + "  " + text)


def run(argv, env=None, cwd=None, timeout=60):
    try:
        r = subprocess.run(argv, env=env, cwd=cwd, timeout=timeout, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        return r.stdout.decode("utf-8", "replace")
    except subprocess.TimeoutExpired:
        return "(no answer in %d s)" % timeout


class Person:
    def __init__(self):
        self.screen = pyte.HistoryScreen(COLS, ROWS, history=5000)
        self.stream = pyte.ByteStream(self.screen)
        self.last = time.time()
        self.lock = threading.Lock()
        env = {k: v for k, v in os.environ.items() if not re.match(r"(VIBEST|HC|HERDR)_", k)}
        env.update(TERM="xterm-256color", LANG="en_US.UTF-8", SHELL="/bin/zsh")
        self.pid, self.fd = pty.fork()
        if self.pid == 0:
            os.chdir(HOME)
            os.execve("/bin/zsh", ["zsh", "-i"], env)
        fcntl.ioctl(self.fd, termios.TIOCSWINSZ, struct.pack("HHHH", ROWS, COLS, 0, 0))
        threading.Thread(target=self.read, daemon=True).start()

    def read(self):
        while True:
            try:
                data = os.read(self.fd, 65536)
            except OSError:
                return
            if not data:
                return
            with self.lock:
                try:
                    self.stream.feed(data)
                except Exception as e:
                    save("99-render.txt", repr(e))
                self.last = time.time()

    def see(self):
        with self.lock:
            return "\n".join(line.rstrip() for line in self.screen.display).strip("\n")

    def quiet(self, seconds, most=60):
        end = time.time() + most
        while time.time() < end and time.time() - self.last < seconds:
            time.sleep(0.2)

    def type(self, text):
        os.write(self.fd, text.encode())

    def line(self, text):
        self.type(text)
        time.sleep(1)
        self.type("\r")

    def prompt(self, most=90):
        end = time.time() + most
        while time.time() < end:
            rows = [r for r in self.see().split("\n") if r.strip()]
            if rows and re.search(r"person \S+ %\s*$", rows[-1]):
                return True
            time.sleep(0.3)
        note("NO PROMPT after %d s" % most)
        return False


def terminals(env):
    try:
        return json.loads(run(["hc", "ls", "--json"], env)).get("terminals", [])
    except Exception:
        return []


def watch(env, name, quiet=60, most=1500):
    started = time.time()
    before = {}
    seen_working = False
    last_busy = time.time()
    both = 0.0
    files = {}
    while time.time() - started < most:
        rows = terminals(env)
        state = {r["address"]: (r.get("name"), r.get("status") or r.get("state")) for r in rows}
        for address, value in state.items():
            if before.get(address) != value:
                note("%s  %s is %s" % (address, value[0], value[1]))
        for address in before:
            if address not in state:
                note("%s is gone" % address)
        before = state
        working = [a for a, v in state.items() if v[1] == "working"]
        if len([a for a in working if a != "t1"]) > 1:
            both += 2
        for path in glob.glob(NOTES + "/**/*", recursive=True) + glob.glob(NOTES + "/.*"):
            if os.path.isfile(path):
                stamp = os.stat(path).st_mtime
                if files.get(path) != stamp:
                    if files or time.time() - stamp < 5:
                        note("file %s written, %d bytes" % (path[len(NOTES) + 1 :], os.path.getsize(path)))
                    files[path] = stamp
        if working:
            seen_working = True
            last_busy = time.time()
        if seen_working and time.time() - last_busy > quiet:
            break
        if not seen_working and time.time() - started > 180:
            note("nothing worked for 180 s")
            break
        time.sleep(2)
    note("%s: quiet after %.0f s; two helpers at work at once for about %.0f s" % (name, last_busy - started, both))


def rows_of(db, query):
    con = sqlite3.connect("file:%s?mode=ro" % db, uri=True)
    con.row_factory = sqlite3.Row
    try:
        return [dict(r) for r in con.execute(query)]
    finally:
        con.close()


def record(env, tag):
    for t in terminals(env):
        text = run(["hc", "read", t["address"], "--lines", "3000"], env)
        text = re.sub(r"\n{3,}", "\n\n", "\n".join(l.rstrip() for l in text.split("\n")))
        save("%s-terminal-%s.txt" % (tag, t["address"]), "### %s %s\n%s" % (t["address"], t.get("name"), text))
    for path in sorted(glob.glob(NOTES + "/**/*", recursive=True)):
        if os.path.isfile(path):
            save("%s-files.txt" % tag, "### %s  %s\n%s" % (path[len(NOTES) + 1 :], time.strftime("%H:%M:%S", time.localtime(os.stat(path).st_mtime)), open(path).read()))
    save("%s-files.txt" % tag, "### ls -A\n" + run(["ls", "-A", NOTES]) + "\n### .git anywhere\n" + (run(["find", TRIAL, "-name", ".git"]) or "none"))
    db = TRIAL + "/vibest/vibest.db"
    names = {r["id"]: (r["title"], r["directory"]) for r in rows_of(db, "SELECT id, title, directory FROM session")}
    for sid, value in names.items():
        save("%s-messages.txt" % tag, "session %s  %s  %s" % (sid, value[0], value[1]))
    for r in rows_of(db, "SELECT * FROM inbox ORDER BY enqueued_at, rowid"):
        who = names.get(r.get("sender_session_id"), (r.get("sender_type"), ""))[0]
        to = names.get(r["recipient_session_id"], ("?", ""))[0]
        save("%s-messages.txt" % tag, "--- %s  %s -> %s (%s)\n%s" % (time.strftime("%H:%M:%S", time.localtime(r["enqueued_at"] / 1000)), who, to, r.get("status"), r.get("text")))


def deep(value, out):
    if isinstance(value, dict):
        for k, v in value.items():
            if isinstance(v, str) and k in ("command", "cmd", "path", "file_path", "target_file", "text", "content", "arguments", "rawInput") and v.strip():
                out.append((k, v))
            else:
                deep(v, out)
    elif isinstance(value, list):
        for v in value:
            deep(v, out)


def calls():
    found = [p for p in glob.glob(HOME + "/.grok/sessions/**/*.jsonl", recursive=True) if "vibest-folder-trial" in p]
    found += glob.glob(TRIAL + "/pi-sessions/**/*.jsonl", recursive=True)
    for number, path in enumerate(sorted(found)):
        save("60-logs.txt", "%2d  %8d  %s" % (number, os.path.getsize(path), path.replace(HOME, "~")))
        last, kept = None, ""
        for line in open(path, errors="replace"):
            out = []
            try:
                deep(json.loads(line), out)
            except ValueError:
                continue
            for k, v in out:
                if v != last and len(v) < 6000 and "<vibest>" not in v:
                    kept += "[%s] %s\n" % (k, v[:900])
                last = v
        save("61-calls-%02d.txt" % number, "### %s\n%s" % (os.path.basename(path), kept[:18000]))


steps = [l.strip() for l in open(HOME + "/trial/steps.md") if l.startswith("       ") and l.strip()]
second = "把 dates.md 按日期先后排好，再在 summary.md 最后加一行，写明还差什么。"
open(OUT + "/before", "w").close()
me = Person()
me.prompt()

note("STEP 1 typed: " + steps[0])
me.line(steps[0])
time.sleep(3)
for _ in range(6):
    me.quiet(4, 30)
    save("10-first-seconds.txt", "### what the person sees at %s\n%s" % (now(), me.see()))
    if os.path.exists(TRIAL + "/vibest/vibest.db"):
        break
inner = dict(l.split("=", 1) for l in run(["sh", HOME + "/trial/try.sh", "env"]).split("\n") if "=" in l)
watch(inner, "step 1")
save("11-person-after-answer.txt", me.see())
record(inner, "12")

note("second sentence typed: " + second)
me.type(second)
time.sleep(2)
save("13-person-second-sentence.txt", "### typed, not sent\n" + me.see())
me.type("\r")
watch(inner, "second sentence")
save("13-person-second-sentence.txt", "### after the answer\n" + me.see())
record(inner, "14")
calls()

note("Ctrl+\\ pressed")
me.type("\x1c")
me.prompt()
save("20-steps-2-and-3.txt", "### after Ctrl+\\\n" + me.see())
note("STEP 2 typed: " + steps[1])
me.line(steps[1])
time.sleep(2)
me.prompt()
save("20-steps-2-and-3.txt", "### after step 2\n" + me.see())
note("STEP 3 typed: " + steps[2])
me.line(steps[2])
time.sleep(3)
me.prompt(180)
note("STEP 3 is back at the prompt")
save("20-steps-2-and-3.txt", "### after step 3\n" + me.see())

left = "### trial folder\n" + run(["ls", "-la", TRIAL])
left += "\n### ~/.vibest\n" + run(["ls", "-la", HOME + "/.vibest"])
left += "\n### temp folder\n" + run(["sh", "-c", 'ls -d "${TMPDIR:-/tmp}"/vibest* /tmp/vibest*'])
left += "\n### processes\n" + run(["sh", "-c", "ps -axo pid,etime,command | grep -E 'folder-trial|vibestd|herdr-core|/pi |grok ' | grep -v grep | cut -c1-200"])
left += "\n### launchd\n" + run(["sh", "-c", "launchctl list | grep -i herdr"])
left += "\n### files written in the home folder since the start\n" + run(["sh", "-c", 'find "$HOME" -newer /tmp/walk/before -type f -path "$HOME/.*" -not -path "$HOME/.cache/*" 2>/dev/null | sed "s#$HOME#~#" | head -60'])
save("21-left.txt", left)

note("SECOND FOLDER: a new person, ~/.vibest does not exist: %s" % (not os.path.exists(HOME + "/.vibest")))
os.makedirs(HOME + "/new-folder", exist_ok=True)
mine = {k: v for k, v in os.environ.items() if not re.match(r"(VIBEST|HC|HERDR|XDG)_", k)}
mine["PATH"] = HOME + "/vibest-app/bin:" + HOME + "/.local/bin:" + os.environ["PATH"]
me.line("clear; cd ~/new-folder")
me.prompt()
note("typed: vibest")
me.line("vibest")
time.sleep(3)
for step in range(9):
    me.quiet(5, 45)
    try:
        there = rows_of(HOME + "/.vibest/vibest.db", "SELECT id FROM session")
    except sqlite3.Error:
        there = []
    save("40-new-person.txt", "### %s, what the person sees\n%s" % (now(), me.see()))
    if there or re.search(r"person \S+ %\s*$", me.see().rstrip()):
        break
    note("Enter pressed")
    me.type("\r")
    time.sleep(2)
time.sleep(15)
save("40-new-person.txt", "### %s, 15 s later\n%s" % (now(), me.see()))
save("40-new-person.txt", "### terminals\n" + run(["hc", "ls", "--json"], mine))
me.type("\x1c")
me.prompt(20)
save("40-new-person.txt", "### after Ctrl+\\\n" + me.see())
save("40-new-person.txt", "### vibest.json\n" + run(["cat", HOME + "/.vibest/vibest.json"]))
save("40-new-person.txt", "### vibest project ls\n" + run([HOME + "/vibest-app/bin/vibest", "project", "ls"], mine, HOME + "/new-folder"))
save("40-new-person.txt", "### ls -A of the folder\n" + run(["ls", "-A", HOME + "/new-folder"]))
run([HOME + "/vibest-app/bin/vibest", "server", "stop"], mine)

everything = ""
for path in sorted(glob.glob(OUT + "/1*.txt") + glob.glob(OUT + "/[234]*.txt")):
    for number, line in enumerate(open(path), 1):
        if re.search(r"\bgit\b|\.git|repositor|branch|commit|worktree|仓库|分支|提交|工作树", line, re.I):
            everything += "%s:%d: %s\n" % (os.path.basename(path), number, line.strip()[:300])
save("02-words-of-git.txt", everything or "none")
note("WALK FINISHED")

os.makedirs(OUT + "/parts", exist_ok=True)
count = 0
for path in sorted(glob.glob(OUT + "/*.txt")):
    text = open(path).read()
    for at in range(0, len(text), 6000):
        count += 1
        with open("%s/parts/%03d.txt" % (OUT, count), "w") as f:
            f.write("##### %s from %d of %d\n%s" % (os.path.basename(path), at, len(text), text[at : at + 6000]))
print("PARTS %d" % count, flush=True)
os._exit(0)
