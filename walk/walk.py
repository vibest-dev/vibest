"""Walks in the real window of the client: python3 walk.py <Vibest.app>, through steps.json with made-up data in both themes, or
python3 walk.py <Vibest.app> <world.json>, through steps-restart.json with the vibestd that real.ts has started. README.md has the
form of a step."""
import json
import re
import signal
import socket
import subprocess as sp
import sys
import time
from fnmatch import fnmatchcase
from pathlib import Path

import data

HERE = Path(__file__).parent
OUT = HERE / "out"
HOME = Path("/tmp/walk-home")
SOCKET = "/tmp/walk.sock"
SCALE = 2
CLIENT = next(Path(sys.argv[1], "Contents/MacOS").iterdir())
EARLIER = list(HERE.parent.glob("earlier/out/Vibest.app/Contents/MacOS/*"))
KEYS = {name: code for code, name in enumerate(
    "a s d f h g z x c v § b q w e r y t 1 2 3 4 6 5 = 9 7 - 8 0 ] o u [ i p Enter l j ' k ; \\ , / n m . Tab Space ` Backspace".split())}
KEYS |= {"Escape": 53, "Delete": 117, "Left": 123, "Right": 124, "Down": 125, "Up": 126}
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

    def reopen(self, theme=None):
        """Quits as a person does, and opens the client again; after an earlier one that of today."""
        if theme:
            self.args = ["--theme", theme]
        self.act("key", KEYS["q"], ["cmd"])
        self.process.wait(20)
        time.sleep(1)
        if self.client != CLIENT:
            sp.run(["cp", self.env["VIBEST_HOME"] + "/desktop/state.json", OUT / "state-earlier.json"], check=True)
        self.client = CLIENT
        self.open()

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
            found = [one["rect"] for one in self.tree()["elements"] if is_meant(one.get(name) or "", wanted)]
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
        if "unless" in event and any(is_meant(one.get("key") or "", event["unless"]) for one in self.tree()["elements"]):
            return
        if kind == "wait":
            self.act("wait", event["s"])
        elif kind == "reopen":
            self.reopen(event.get("theme"))
        elif kind == "type":
            self.act("type", event["text"])
        elif kind == "key":
            self.act("key", KEYS[event["name"]], [one for one in ("cmd", "shift", "alt", "ctrl") if event.get(one)])
        elif kind == "copied":
            copied = sp.run(["pbpaste"], capture_output=True, text=True).stdout
            if not event.get("keep"):
                sp.run(["pbcopy"], input="", text=True, check=True)
            wanted = "\n+".join(event.get("match") or [re.escape(one) for one in event["text"].splitlines() if one])
            if not re.fullmatch(wanted, copied):
                raise ValueError(f"copied is {copied!r}, not {wanted!r}")
            print(f"       copied: {copied!r}")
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

    def picture(self, file):
        sp.run(["screencapture", "-x", "-R" + ",".join(f"{one:.0f}" for one in self.place), file], check=True)

    def close(self):
        self.mouse.stdin.close()
        self.process.terminate()
        self.process.wait(10)
        self.log.close()


def hand(*what):
    return sp.run([HERE / "hand", *what], check=True, capture_output=True, text=True).stdout.strip()


def lights(window, name, picture, keys):
    """How far the middle of the three buttons is from the middle of each element, and of what is drawn in it."""
    rects = [window.rect(key) for key in keys]
    found = json.loads(hand("measure", str(picture), str(SCALE), json.dumps(rects)))
    buttons = [found[one] for one in ("red", "yellow", "green")]
    if not all(buttons):
        return told(False, f"{name}: the three buttons are not all seen: {found}")
    middle = sum(one["y"] for one in buttons) / 3
    print(f"       {name}: buttons at y {[one['y'] for one in buttons]}, x {[one['x'] for one in buttons]}, {buttons[0]['w']} wide")
    for key, rect, ink in zip(keys, rects, found["ink"]):
        box = rect[1] + rect[3] / 2
        told(abs(box - middle) <= 0.5, f"{name}: {key}: its middle {box:.2f}, the buttons' {middle:.2f}, {box - middle:+.2f} points")
        if ink:
            print(f"       what is drawn in it: middle {ink['y']:.2f}, {ink['y'] - middle:+.2f} points, {ink['h']:.1f} high")


def walk(theme, all_steps, args, env, client=CLIENT):
    window = Window(theme, args, env, client)
    video = sp.Popen(["screencapture", "-v", "-k", "-x", "-R" + ",".join(f"{one:.0f}" for one in window.place), OUT / f"{theme}.mov"],
                     stdin=sp.DEVNULL)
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
            except (LookupError, ValueError) as why:
                told(False, f"{name}: {why}")
                window.picture(OUT / f"{name}-stopped.png")
                (OUT / f"{name}-stopped.tree.json").write_text(json.dumps(window.tree()))
    finally:
        video.send_signal(signal.SIGINT)
        try:
            print("video:", video.wait(20))
        except sp.TimeoutExpired:
            video.kill()
            told(False, "the video did not end")
        window.close()


def made_up(theme, all_steps):
    """The fixture, with the answers that the steps need."""
    fixture = data.fixture(theme)
    for step in all_steps:
        for part in ("answers", "after"):
            fixture.setdefault(part, {}).update(step.get(part, {}))
    file = Path("/tmp/walk-fixture.json")
    file.write_text(json.dumps(fixture))
    return ["--fixture", file]


if __name__ == "__main__":
    OUT.mkdir(exist_ok=True)
    if len(sys.argv) > 2:
        world = json.loads(Path(sys.argv[2]).read_text())
        walk("restart", steps("steps-restart.json", world["names"]), ["--theme", "light"], world["env"], EARLIER[0])
    else:
        (HOME / "Library").mkdir(parents=True, exist_ok=True)
        env = {"HOME": str(HOME), "VIBEST_HOME": str(HOME / ".vibest"), "PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "TMPDIR": "/tmp"}
        all_steps = steps("steps.json", data.names())
        for theme in ("light", "dark"):
            walk(theme, all_steps, made_up(theme, all_steps), env)
    (OUT / "results.txt").write_text("\n".join(results) + "\n")
    sys.exit(any(one.startswith("FAULT") for one in results))
