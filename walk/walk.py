"""Walks in the real window of the client: python3 walk.py <Vibest.app>, through steps.json with made-up data in both themes, or
python3 walk.py <Vibest.app> <world.json>, through steps-restart.json with the vibestd that real.ts has started. README.md has the
form of a step."""
import importlib
import json
import os
import platform
import re
import shutil
import signal
import socket
import subprocess as sp
import sys
import threading
import time
from fnmatch import fnmatchcase
from pathlib import Path

data = importlib.import_module(os.environ.get("DATA", "data"))

HERE = Path(__file__).parent
OUT = HERE / os.environ.get("OUT", "out")
HOME = Path("/tmp/walk-home-" + OUT.name)
SOCKET = "/tmp/walk.sock"
SCALE = 2
CLIENT = next(Path(sys.argv[1], "Contents/MacOS").iterdir())
EARLIER = list(HERE.parent.glob(f"earlier/out/{os.environ.get('EARLIER', '')}/Vibest.app/Contents/MacOS/*"))
KEYS = {name: code for code, name in enumerate(
    "a s d f h g z x c v § b q w e r y t 1 2 3 4 6 5 = 9 7 - 8 0 ] o u [ i p Enter l j ' k ; \\ , / n m . Tab Space ` Backspace".split())}
KEYS |= {"Escape": 53, "Delete": 117, "Left": 123, "Right": 124, "Down": 125, "Up": 126}
# The commands that a played script runs by name, where the menu bar has them.
MENUS = {"go-to.open": ("Window", "Go to…"), "tab.next": ("Window", "Next session or terminal"),
         "session.new": ("File", "New session")}
results = []


def told(ok, what):
    results.append(("ok     " if ok else "FAULT  ") + what)
    print(results[-1], flush=True)


def steps(file, names):
    """The steps, with {the title of an agent} as the end of its keys."""
    text = (HERE / file).read_text()
    for name, key in names.items():
        text = text.replace("{" + name + "}", key)
    return json.loads(text)


def is_meant(key, wanted):
    """A * in the wanted key stands for anything."""
    return fnmatchcase(key, wanted) if "*" in wanted else key == wanted


class Window:
    def __init__(self, name, args, env, client=CLIENT):
        self.client = client
        self.name, self.leaves, self.before = name, 0, {}
        self.log = (OUT / f"{name}.log").open("w")
        self.args, self.env = args, env
        self.open()
        self.mouse = sp.Popen([HERE / "hand", "play"], stdin=sp.PIPE, stdout=sp.PIPE, text=True)

    def open(self):
        Path(SOCKET).unlink(missing_ok=True)
        self.process = sp.Popen([self.client, *self.args, "--inspect-socket", SOCKET], env=self.env, stdout=self.log, stderr=self.log)
        for _ in range(80):
            try:
                self.rest()
                break
            except OSError:
                time.sleep(0.5)
        else:
            raise RuntimeError("no window")
        time.sleep(2)
        self.place = json.loads(hand("window", str(self.process.pid)))
        hand("front", str(self.process.pid))
        time.sleep(1)

    def reopen(self, theme=None, is_away=False):
        """Quits as a person does, and opens the client again; after an earlier one that of today."""
        if theme:
            self.args = ["--theme", theme]
        self.act("key", KEYS["q"], ["cmd"])
        self.process.wait(20)
        time.sleep(1)
        if self.client != CLIENT:
            sp.run(["cp", self.env["VIBEST_HOME"] + "/desktop/state.json", OUT / "state-earlier.json"], check=True)
        self.client = CLIENT
        if is_away:
            away(Path(self.world()["late"]))
        self.open()

    def world(self):
        return json.loads(Path(sys.argv[2]).read_text())

    def ask(self, method, **params):
        with socket.socket(socket.AF_UNIX) as line:
            line.settimeout(30)
            line.connect(SOCKET)
            line.sendall(json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode() + b"\n")
            answer = json.loads(line.makefile().readline())
        if "error" in answer:
            raise RuntimeError(f"{method}: {answer['error']}")
        return answer["result"]

    def rest(self):
        """Waits until the window is at rest; a mark that turns never is, so not for ever."""
        time.sleep(0.2)  # What the hand did reaches the window a moment later.
        try:
            self.ask("wait", idle=True, timeout=3)
        except RuntimeError:
            pass

    def tree(self):
        found = self.ask("tree")
        return found.get("tree", found)

    def act(self, *what):
        self.mouse.stdin.write(json.dumps(what) + "\n")
        self.mouse.stdin.flush()
        if self.mouse.stdout.readline().strip() != "ok":
            raise RuntimeError(f"the hand stopped at {what}")

    def rect(self, wanted, name="key", is_last=False):
        for _ in range(10):
            # df0.n13/gutter/plus names an element by the end of its path.
            is_it = lambda one: is_meant(one.get(name) or "", wanted) or name == "key" and (one.get("path") or "").endswith("/" + wanted)
            found = [one["rect"] for one in self.tree()["elements"] if is_it(one)]
            if found:
                return found[-1 if is_last else 0]
            time.sleep(0.3)
        raise LookupError(f"{wanted} is not there")

    def point(self, event, key="key", at="at"):
        """Where on the screen this is."""
        if key in event:
            name = "text" if key in ("words", "to_words") else "key"
            x, y, w, h = self.rect(event[key], name, event.get("last", False))
            across, down = event.get(at, [0.5, 0.5])
            x, y = x + w * across, y + h * down
        elif key == "key" and "words" in event:
            return self.point(event, "words")
        else:
            x, y = event["x"], event["y"]
        if not (0 <= x <= self.place[2] and 0 <= y <= self.place[3]):
            raise LookupError(f"{event} is at {x:.0f}, {y:.0f}, outside the window")
        return self.place[0] + x, self.place[1] + y

    def play(self, event):
        kind = event["type"]
        is_there = lambda wanted: any(is_meant(one.get("key") or "", wanted) for one in self.tree()["elements"])
        if "unless" in event and is_there(event["unless"]) or "if" in event and not is_there(event["if"]):
            return
        if kind == "wait":
            self.act("wait", event["s"])
        elif kind == "reopen":
            self.reopen(event.get("theme"), event.get("away", False))
        elif kind == "type":
            self.act("type", event["text"])
        elif kind == "key":
            self.act("key", KEYS[event["name"]], [one for one in ("cmd", "shift", "alt", "ctrl") if event.get(one)])
        elif kind == "menu":
            self.act("menu", self.process.pid, *MENUS[event["menu"]])
        elif kind == "copied":
            copied = sp.run(["pbpaste"], capture_output=True, text=True).stdout
            if not event.get("keep"):
                sp.run(["pbcopy"], input="", text=True, check=True)
            wanted = "\n+".join(event.get("match") or [re.escape(one) for one in event["text"].splitlines() if one])
            if not re.fullmatch(wanted, copied):
                raise ValueError(f"copied is {copied!r}, not {wanted!r}")
            print(f"       copied: {copied!r}")
        elif kind == "leave":
            self.leave_often(event)
        elif kind == "connects":
            Path(self.world()["late"]).unlink()
        elif kind == "away":
            away(Path(self.world()["late"]))
        elif kind == "rows":
            self.rows(event.get("may_differ", False))
        elif kind == "show":
            self.show(event["key"])
        elif kind == "unfold":
            for project in event["projects"]:
                if not self.listed()[1].get(project):
                    self.show(f"project-{project}")
                    self.play({"type": "tap", "key": f"project-{project}"})
                    self.act("wait", 0.8)
        elif kind == "kept-rows":
            self.kept_rows(event)
        elif kind == "kept-copy":
            file = Path(self.env["VIBEST_HOME"]) / "desktop/state.before-sidebar.json"
            if file.exists() != event["is"]:
                raise ValueError(f"{file.name} is{'' if file.exists() else ' not'} there")
            if event["is"] and file.read_bytes() != (OUT / "state-earlier.json").read_bytes():
                raise ValueError(f"{file.name} is not what the earlier client left")
        elif kind == "moves":
            self.moves(event["key"])
        elif kind == "drag":
            x, y = self.point(event)
            if "to" in event or "to_words" in event:
                to = self.point(event, "to" if "to" in event else "to_words", "to_at")
            else:
                to = x + event.get("dx", 0), y + event.get("dy", 0)
            self.act("move", x, y, 0.4)
            self.act("down", 1)
            self.act("wait", 0.15)
            self.act("move", *to, event.get("dur", 0.6))
            self.act("wait", 0.3)
            self.act("up", 1)
        else:
            if kind != "up" or "key" in event or "x" in event:
                self.act("move", *self.point(event), 0.4)
            if kind in ("tap", "double-click"):
                for click in range(1, 2 + (kind == "double-click")):
                    self.act("down", click)
                    self.act("wait", 0.05)
                    self.act("up", click)
            elif kind == "secondary-click":
                self.act("right")
            elif kind in ("down", "up"):
                self.act(kind, 1)
            elif kind == "wheel":
                self.act("wheel", event["dy"])
            elif kind != "move":
                raise ValueError(f"unknown: {event}")

    def sidebar(self, wheel=None):
        """The rows in view that are pinned, and those of the list below them: the key of each, and the words in it."""
        x, y, w, h = self.rect("sidebar-lists")
        if wheel is not None:
            self.act("move", self.place[0] + x + w / 2, self.place[1] + y + h / 2, 0.1)
            self.act("wheel", wheel)
            time.sleep(0.25)  # Not rest(): with a mark that turns it would wait each time.
        elements = sorted(self.tree()["elements"], key=lambda one: one["rect"][1])
        pinned, listed = [], []
        for one in elements:
            left, top, width, height = one["rect"]
            if left > x + w or not re.match("(project-github|session-row-|split-row-)", one.get("key") or ""):
                continue
            is_in = lambda it: left <= it[0] and top <= it[1] and it[0] + it[2] <= left + width + 1 and it[1] + it[3] <= top + height + 1
            words = [it["text"] for it in elements if it.get("text") and it.get("role") == "text" and is_in(it["rect"])]
            (pinned if top + height <= y + 1 else listed).append((one["key"], words))
        return pinned, listed

    def listed(self):
        """The pinned rows, and those of each project, also of what has to be scrolled to."""
        pinned, found = self.sidebar(2000)
        for _ in range(40):
            now = self.sidebar(-240)[1]
            keys = [[key for key, _ in some] for some in (found, now)]
            both = next((many for many in range(min(map(len, keys)), 0, -1) if keys[0][-many:] == keys[1][:many]), 0)
            if not both:
                raise ValueError(f"nothing in common after scrolling: {keys}")
            if both == len(now):
                break
            found += now[both:]
        self.sidebar(2000)
        self.act("move", self.place[0] + 700, self.place[1] + 420, 0.2)
        self.act("wait", 0.8)
        project = []
        projects = {"": project}
        for key, words in found:
            if key.startswith("project-"):
                # Seen twice, a project keeps both parts: what is in them is then seen twice too.
                project = projects.setdefault(key.removeprefix("project-"), [])
            else:
                project.append((key.removeprefix("session-row-"), words))
        return [(key.removeprefix("session-row-"), words) for key, words in pinned], {name: some for name, some in projects.items() if name or some}

    def show(self, key):
        """Scrolls the list of the sidebar until the whole element is in view."""
        x, y, w, h = self.rect("sidebar-lists")
        self.sidebar(2000)
        for _ in range(60):
            found = [one["rect"] for one in self.tree()["elements"] if is_meant(one.get("key") or "", key)]
            if found and found[0][1] + found[0][3] <= y + h:
                return
            self.sidebar(-120)
        raise LookupError(f"{key} is not in the sidebar")

    def rows(self, may_differ):
        """The rows of the sidebar against those that vibest ls gives, by project and in order."""
        world = self.world()
        for _ in range(5):
            seen = {name: [key for key, _ in some] for name, some in self.listed()[1].items()}
            # A project with one row is that row.
            seen = {name: rows or world["rows"].get(name, [])[:1] for name, rows in seen.items()}
            if seen == world["rows"]:
                break
            time.sleep(0.5)
        named = lambda rows: {name.split("/")[-1]: [world["titles"].get(one, one) for one in some] for name, some in rows.items()}
        count = lambda rows: sum(map(len, rows.values()))
        print(f"       vibest ls gives {count(world['rows'])} rows, the sidebar shows {count(seen)}: {json.dumps(named(seen), ensure_ascii=False)}")
        if seen != world["rows"] and not may_differ:
            raise ValueError(f"the sidebar shows {named(seen)}, vibest ls gives {named(world['rows'])}")

    def kept_rows(self, event):
        """The rows of a client that has read what an earlier one saved. "order": by "age", as "before", or the "same" rows as
        before. With "all" each row that vibest ls gives is there. With "earlier" they are only told and kept to compare with."""
        world = self.world()
        sessions, faults = world["sessions"], []
        pinned, projects = self.listed()
        by_title = {one["title"]: key for key, one in sessions.items()}
        # What stands together is told by the names in its row.
        parts = lambda key, words: [by_title[one] for one in words if one in by_title] if key.startswith("split-row-") else [key]
        now = {"pinned": pinned} | projects
        rows = {name: [one for row in some for one in parts(*row)] for name, some in now.items()}
        every = [one for some in rows.values() for one in some]
        title = lambda key: sessions[key]["title"] if key in sessions else key
        for name, some in rows.items():
            told_of = [title(one) + (" (ended)" if sessions.get(one, {}).get("state") == "stopped" else "") for one in some]
            print(f"       {name.split('/')[-1]}: {len(some)} rows: {json.dumps(told_of, ensure_ascii=False)}")
        if event.get("earlier"):
            self.before = rows
            return
        for one in {one for one in every if every.count(one) > 1}:
            faults.append(f"{title(one)} stands there {every.count(one)} times")
        for some in now.values():
            for key, words in some:
                known = sessions.get(key)
                if key.startswith(("split-row-", "terminal:")):
                    continue
                if not known:
                    faults.append(f"the row {key} {words} is of no conversation that there is")
                elif known["title"] not in words:
                    faults.append(f"the row of {known['title']} says {words}")
        for one in every:
            state = sessions.get(one, {})
            if state.get("state") == "archived" or state.get("state") == "stopped" and state["isAgent"]:
                faults.append(f"{title(one)} is {state['state']} and has a row")
        for name, some in world["rows"].items():
            # A project with one row is that row.
            missing = [one for one in some if one not in every][0 if rows.get(name) else 1:]
            if event.get("all") and missing:
                faults.append(f"no row in {name}: {[title(one) for one in missing]}")
        for name, some in rows.items():
            order = [one for one in some if one in sessions]
            if event["order"] == "age":
                wanted = sorted(order, key=lambda one: sessions[one]["createdAt"])
            else:
                had = self.before.get(name, [])
                wanted, order = [one for one in had if one in order], [one for one in order if one in had]
            if order != wanted:
                faults.append(f"{name} stands in the order {[title(one) for one in order]}, not {[title(one) for one in wanted]}")
        if event["order"] == "same" and rows != self.before:
            faults.append("the rows are not those of before")
        self.before = rows
        if faults:
            raise ValueError("; ".join(faults))

    def moves(self, key):
        """Whether something moves in a row, with three pictures of it."""
        place = self.rect(key)
        files = [OUT / f"{self.name}-row-{number}.png" for number in range(1, 4)]
        whole = [Path(f"/tmp/{file.name}") for file in files]
        for file, all_of_it in zip(files, whole):
            self.picture(all_of_it)
            near = [self.place[0] + place[0], self.place[1] + place[1], place[2], place[3]]
            sp.run(["screencapture", "-x", "-R" + ",".join(f"{one:.0f}" for one in near), file], check=True)
            self.act("wait", 0.3)
        parts = [json.loads(hand("differs", str(whole[0]), str(one), str(SCALE), json.dumps([place])))[0] for one in whole[1:]]
        print(f"       {', '.join(f'{one:.1%}' for one in parts)} of the row is not the same a moment later")
        if not any(0 < one < 0.1 for one in parts):
            raise ValueError("nothing small moves in the row")

    def leave_often(self, event):
        faults = []
        for _ in range(event.get("times", 1)):
            try:
                self.leave(event)
            except ValueError as why:
                faults.append(str(why))
        if faults:
            raise ValueError(f"{len(faults)} of {event.get('times', 1)} times: " + " / ".join(faults))

    def leave(self, event):
        """Rests on a row until its card stands, then one quick move away: half a second later neither card nor lit row is seen."""
        self.leaves += 1
        start = self.point(event, "row")
        x, y, w, h = self.place
        out = {"left": (x - 40, start[1]), "right": (x + w + 40, start[1]), "below": (x + w / 2, y + h + 40)}
        goal = out[event["out"]] if "out" in event else self.point(event, "to", "to_at")
        pictures = {one: OUT / f"{self.name}-leave-{self.leaves}-{one}.png" for one in ("before", "rests", "gone")}
        self.act("move", *goal, 0.4)
        self.act("wait", 1.5)
        self.picture(pictures["before"])
        self.act("move", *start, 0.4)
        self.act("wait", 1.2)
        places = {"card": self.rect("project-card-card"), "lit row": self.rect(event["row"])}
        self.picture(pictures["rests"])
        self.act("move", *goal, 0.08)
        since = time.monotonic()
        # Nothing is asked of the client before the picture: a question could wake it.
        self.act("wait", 0.35)
        self.picture(pictures["gone"])
        late = time.monotonic() - since
        share = lambda one: json.loads(hand("differs", *map(str, (pictures["before"], pictures[one], SCALE, json.dumps([*places.values()])))))
        faults = []
        for what, stood, stays in zip(places, share("rests"), share("gone")):
            print(f"       {what}: {stood:.1%} of its place differed at rest, {stays:.1%} {late:.2f} s after the move")
            if stood < 0.01:
                faults.append(f"the {what} was not seen at rest")
            if stays > 0.01:
                faults.append(f"the {what} is still seen {late:.2f} s after the move")
        for one in self.tree()["elements"]:
            if one.get("key") == "project-card-card" or one.get("key") == event["row"] and one.get("hover"):
                faults.append(f"{one['key']} is still there in the tree")
        if faults:
            raise ValueError("; ".join(faults))

    def picture(self, file):
        sp.run(["screencapture", "-x", "-R" + ",".join(f"{one:.0f}" for one in self.place), file], check=True)

    def close(self):
        self.mouse.stdin.close()
        self.process.terminate()
        self.process.wait(10)
        self.log.close()


def hand(*what):
    return sp.run([HERE / "hand", *what], check=True, capture_output=True, text=True).stdout.strip()


class Film(threading.Thread):
    """The window in motion. The screencapture of macOS 15 keeps only the first picture of a film: there it is made of pictures."""

    def __init__(self, name, place):
        super().__init__(daemon=True)
        self.file = OUT / f"{name}.mov"
        self.place = "-R" + ",".join(f"{one:.0f}" for one in place)
        self.is_over = threading.Event()
        self.start()

    def run(self):
        if int(platform.mac_ver()[0].split(".")[0]) >= 26:
            film = sp.Popen(["screencapture", "-v", "-k", "-x", self.place, self.file], stdin=sp.DEVNULL)
            self.is_over.wait()
            film.send_signal(signal.SIGINT)
            film.wait(20)
            return
        pictures = Path(f"/tmp/film-{self.file.stem}")
        pictures.mkdir(parents=True)
        many, since = 0, time.monotonic()
        while not self.is_over.wait(0.05):
            sp.run(["screencapture", "-x", "-C", "-t", "jpg", self.place, pictures / f"{many:06}.jpg"], check=True)
            many += 1
        rate = many / (time.monotonic() - since)
        sp.run(["ffmpeg", "-v", "error", "-y", "-framerate", f"{rate:.3f}", "-i", pictures / "%06d.jpg", "-vf", "crop=trunc(iw/2)*2:trunc(ih/2)*2",
                "-c:v", "libx264", "-crf", "26", "-pix_fmt", "yuv420p", self.file], check=True)
        shutil.rmtree(pictures)
        print(f"film: {many} pictures, {rate:.1f} a second")

    def end(self):
        self.is_over.set()
        self.join(600)


def away(late):
    """The other computer is out of reach until the event connects."""
    late.touch()
    lines = Path(f"{late}.pids")
    for pid in lines.read_text().split():
        try:
            os.kill(int(pid), signal.SIGTERM)
        except ProcessLookupError:
            pass
    lines.write_text("")
    time.sleep(3)


def lights(window, name, picture, keys):
    """How far the middle of the three buttons is from the middle of each element, and of what is drawn in it."""
    rects = [window.rect(key) for key in keys]
    found = json.loads(hand("measure", str(picture), str(SCALE), json.dumps(rects)))
    buttons = [found[one] for one in ("red", "yellow", "green")]
    if not all(buttons):
        return told(False, f"{name}: the three buttons are not all seen: {found}")
    middle = sum(one["y"] for one in buttons) / 3
    told(abs(middle - 24) <= 0.5, f"{name}: the three buttons are at {middle:.2f}, not at 24" if abs(middle - 24) > 0.5 else f"{name}: the three buttons are at {middle:.2f}")
    print(f"       {name}: buttons at y {[one['y'] for one in buttons]}, x {[one['x'] for one in buttons]}, {buttons[0]['w']} wide")
    for key, rect, ink in zip(keys, rects, found["ink"]):
        box = rect[1] + rect[3] / 2
        told(abs(box - middle) <= 0.5, f"{name}: {key}: its middle {box:.2f}, the buttons' {middle:.2f}, {box - middle:+.2f} points")
        if ink:
            print(f"       what is drawn in it: middle {ink['y']:.2f}, {ink['y'] - middle:+.2f} points, {ink['h']:.1f} high")


def walk(theme, all_steps, args, env, client=CLIENT):
    window = Window(theme, args, env, client)
    film = Film(theme, window.place)
    time.sleep(2)
    try:
        for number, step in enumerate(all_steps, 1):
            name = f"{theme}-{number:02}-{step['name']}"
            try:
                for event in step["events"]:
                    window.play(event)
                    window.rest()
                window.act("wait", 0.4)
                picture = OUT / f"{name}.png"
                window.picture(picture)
                tree = window.tree()
                (OUT / f"{name}.tree.json").write_text(json.dumps(tree))
                for wanted in step.get("expect", []):
                    is_so = sp.run(["jq", "-e", wanted], input=json.dumps(tree), text=True, capture_output=True)
                    told(is_so.returncode == 0, f"{name}: {wanted}" + is_so.stderr)
                if step.get("lights"):
                    lights(window, name, picture, step["lights"])
                told(True, name)
            except (LookupError, ValueError, RuntimeError) as why:
                told(False, f"{name}: {why}")
                window.picture(OUT / f"{name}-stopped.png")
                (OUT / f"{name}-stopped.tree.json").write_text(json.dumps(window.tree()))
    finally:
        film.end()
        window.close()


def made_up(theme, all_steps):
    """The fixture, with the answers that the steps need."""
    given = os.environ.get("FIXTURE")
    fixture = json.loads((HERE / given).read_text()) | {"settings": {"colorMode": theme}} if given else data.fixture(theme)
    for step in all_steps:
        for part in ("answers", "after"):
            fixture.setdefault(part, {}).update(step.get(part, {}))
    file = Path("/tmp/walk-fixture.json")
    file.write_text(json.dumps(fixture))
    return ["--fixture", file]


def names_in(fixture):
    """What the agents of a given fixture are called, as data.names()."""
    lists = [step["lists"] for step in json.loads((HERE / fixture).read_text())["steps"] if "lists" in step]
    all_sessions = [one for each in lists for one in each["sessions"]]
    return data.names() | {one["title"]: f"session:{one['environmentId']}:{one['sessionId']}" for one in all_sessions}


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    file = os.environ.get("STEPS")
    if len(sys.argv) > 2:
        world = json.loads(Path(sys.argv[2]).read_text())
        if "late" in world:
            desktop = Path(world["env"]["VIBEST_HOME"]) / "desktop"
            for theme in os.environ.get("THEMES", "light dark").split():
                # As at the first start of the client: it finds nothing that an earlier one saved.
                for one in desktop.glob("state*"):
                    one.unlink()
                if EARLIER:
                    Path(world["late"]).unlink(missing_ok=True)
                else:
                    away(Path(world["late"]))
                walk(theme, steps(file, world["names"]), ["--theme", theme], world["env"], *EARLIER)
                for one in desktop.glob("state*.json"):
                    shutil.copy(one, OUT / f"{theme}-left-{one.name}")
        else:
            walk("restart", steps(file or "steps-restart.json", world["names"]), ["--theme", "light"], world["env"], EARLIER[0] if EARLIER and not os.environ.get("FRESH") else CLIENT)
    else:
        (HOME / "Library").mkdir(parents=True, exist_ok=True)
        env = {"HOME": str(HOME), "VIBEST_HOME": str(HOME / ".vibest"), "PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "TMPDIR": "/tmp"}
        all_steps = steps(file or "steps.json", names_in(os.environ["FIXTURE"]) if "FIXTURE" in os.environ else data.names())
        for theme in ("light", "dark"):
            walk(theme, all_steps, made_up(theme, all_steps), env)
    (OUT / "results.txt").write_text("\n".join(results) + "\n")
    sys.exit(any(one.startswith("FAULT") for one in results))
