"""Walks all 13 required flows in the real Vibest.app window on macOS 26 with a real vibestd."""
import json
import os
import re
import socket
import subprocess as sp
import sys
import time
from fnmatch import fnmatchcase
from pathlib import Path

HERE = Path(__file__).parent
APP = Path(sys.argv[1])
WORLD = json.loads(Path(sys.argv[2]).read_text())
OUT = Path(sys.argv[3])
OUT.mkdir(parents=True, exist_ok=True)
CLIENT = next(Path(APP, "Contents/MacOS").iterdir())
SOCKET = "/tmp/walk-real.sock"
SCALE = 2

KEYS = {
    "a": 0, "b": 11, "c": 8, "d": 2, "e": 14, "f": 3, "g": 5, "h": 4, "q": 12,
    "Enter": 36, "Tab": 48, "Space": 49, "Escape": 53, "Left": 123, "Right": 124, "Down": 125, "Up": 126,
}

results = []
step_details = []


def hand(*args):
    return sp.run([str(HERE / "hand"), *map(str, args)], check=True, capture_output=True, text=True).stdout.strip()


def hand_json(*args):
    return json.loads(hand(*args))


def told(ok, name, detail=""):
    tag = "ok     " if ok else "FAULT  "
    line = f"{tag}{name}" + (f" — {detail}" if detail else "")
    results.append(line)
    step_details.append({"name": name, "ok": ok, "detail": detail})
    print(line, flush=True)


def matches(value, wanted):
    val = value or ""
    return fnmatchcase(val, wanted) if "*" in wanted else val == wanted


def set_macos_dark(dark: bool):
    val = "true" if dark else "false"
    sp.run(
        [
            "osascript",
            "-e",
            f'tell application "System Events" to tell appearance preferences to set dark mode to {val}',
        ],
        check=False,
    )
    time.sleep(0.7)


class Client:
    def __init__(self, theme: str, env: dict):
        self.theme = theme
        self.env = env
        self.log = (OUT / f"client-{theme}.log").open("w")
        self.mouse = sp.Popen([str(HERE / "hand"), "play"], stdin=sp.PIPE, stdout=sp.PIPE, text=True)
        Path(SOCKET).unlink(missing_ok=True)
        self.proc = sp.Popen(
            [str(CLIENT), "--theme", theme, "--inspect-socket", SOCKET],
            env=env,
            stdout=self.log,
            stderr=self.log,
        )
        for _ in range(90):
            try:
                self.rest()
                break
            except OSError:
                time.sleep(0.5)
        else:
            raise RuntimeError("window inspect socket did not come up")
        time.sleep(1.5)
        hand("front", self.proc.pid)
        hand("place", self.proc.pid, 20, 40, 1400, 840)
        time.sleep(1.0)
        self.place = hand_json("window", self.proc.pid)
        print(f"[{theme}] pid={self.proc.pid} window={self.place}", flush=True)

    def ask(self, method, **params):
        with socket.socket(socket.AF_UNIX) as s:
            s.settimeout(30)
            s.connect(SOCKET)
            s.sendall(json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode() + b"\n")
            answer = json.loads(s.makefile().readline())
        if "error" in answer:
            raise RuntimeError(f"{method}: {answer['error']}")
        return answer["result"]

    def rest(self):
        time.sleep(0.2)
        try:
            self.ask("wait", idle=True, timeout=3)
        except RuntimeError:
            pass

    def tree(self):
        found = self.ask("tree")
        return found.get("tree", found)

    def elements(self):
        return self.tree().get("elements", [])

    def find(self, key=None, text=None, timeout=12.0, last=False):
        end = time.monotonic() + timeout
        while True:
            found = []
            for el in self.elements():
                if key is not None and not matches(el.get("key"), key):
                    continue
                if text is not None and text not in (el.get("text") or el.get("label") or ""):
                    continue
                if el.get("rect"):
                    found.append(el)
            if found:
                return found[-1 if last else 0]
            if time.monotonic() > end:
                raise LookupError(f"not found: key={key!r} text={text!r}")
            time.sleep(0.3)

    def has(self, key=None, text=None):
        for el in self.elements():
            if key is not None and not matches(el.get("key"), key):
                continue
            if text is not None and text not in (el.get("text") or el.get("label") or ""):
                continue
            return True
        return False

    def wait_gone(self, key, timeout=10.0):
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            if not self.has(key=key):
                return
            time.sleep(0.25)
        raise RuntimeError(f"still present: {key}")

    def act(self, *what):
        self.mouse.stdin.write(json.dumps(what) + "\n")
        self.mouse.stdin.flush()
        if self.mouse.stdout.readline().strip() != "ok":
            raise RuntimeError(f"hand failed on {what}")

    def screen_pt(self, el, ax=0.5, ay=0.5):
        x, y, w, h = el["rect"]
        return self.place[0] + x + w * ax, self.place[1] + y + h * ay

    def tap(self, key=None, text=None, ax=0.5, ay=0.5, timeout=12.0, last=False):
        el = self.find(key=key, text=text, timeout=timeout, last=last)
        sx, sy = self.screen_pt(el, ax, ay)
        self.act("move", sx, sy, 0.25)
        self.act("down", 1)
        self.act("wait", 0.05)
        self.act("up", 1)
        self.rest()
        return el

    def right_click(self, key=None, text=None):
        el = self.find(key=key, text=text)
        sx, sy = self.screen_pt(el)
        self.act("move", sx, sy, 0.25)
        self.act("right")
        self.rest()
        return el

    def shot(self, name, rect=None):
        r = rect if rect is not None else self.place
        dest = OUT / f"{name}.png"
        sp.run(["screencapture", "-x", "-R" + ",".join(f"{v:.0f}" for v in r), str(dest)], check=True)
        return dest

    def dump_tree(self, name):
        (OUT / f"{name}.tree.json").write_text(json.dumps(self.tree()))

    def close(self):
        try:
            self.act("key", KEYS["q"], ["cmd"])
            self.proc.wait(timeout=12)
        except Exception:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=8)
            except Exception:
                self.proc.kill()
        try:
            self.mouse.stdin.close()
            self.mouse.wait(timeout=5)
        except Exception:
            self.mouse.kill()
        self.log.close()


def probe_status(pid, baseline_bar, bar_rect):
    found = hand_json("status", pid)
    if found:
        return found
    tmp = OUT / "_probe_bar.png"
    sp.run(["screencapture", "-x", "-R" + ",".join(f"{v:.0f}" for v in bar_rect), str(tmp)], check=True)
    diff = hand_json("diffbar", baseline_bar, tmp, *bar_rect)
    tmp.unlink(missing_ok=True)
    return diff


def wait_overlay(pid, want_present=True, timeout=12.0):
    end = time.monotonic() + timeout
    while True:
        wins = hand_json("windows", pid)
        ov = [w for w in wins if w["layer"] > 25 and w["w"] >= 200 and w["h"] >= 40 and w["alpha"] > 0]
        if want_present and ov:
            return ov[0]
        if not want_present and not ov:
            return None
        if time.monotonic() > end:
            raise RuntimeError(f"overlay want={want_present} failed; windows={wins}")
        time.sleep(0.2)


def run_step(name, fn):
    try:
        detail = fn() or ""
        told(True, name, detail)
    except Exception as exc:
        told(False, name, str(exc))


def main():
    set_macos_dark(False)
    screen = hand_json("screen")
    sw, sh = screen[2], screen[3]
    bar_rect = [max(0, sw - 440), 0, 240, 28]
    baseline_bar = OUT / "00-baseline-bar.png"
    sp.run(["screencapture", "-x", "-R" + ",".join(f"{v:.0f}" for v in bar_rect), str(baseline_bar)], check=True)

    c = Client("light", WORLD["env"])
    light_shot = None
    try:
        # 1. Start
        def step_start():
            nonlocal light_shot
            c.find(key="sidebar-lists", timeout=15)
            alpha = c.find(key="project-*alpha*", timeout=15)
            beta = c.find(key="project-*beta*", timeout=15)
            light_shot = c.shot("01-start-light")
            c.dump_tree("01-start-light")
            m = hand_json("measure", light_shot, SCALE, "[]")
            lights_ok = all(m.get(k) for k in ("red", "yellow", "green"))
            if not lights_ok:
                raise RuntimeError(f"traffic lights missing: {m}")
            return f"alpha={alpha['key']} beta={beta['key']} window={c.place}"

        run_step("01-start", step_start)

        # 2. Sidebar floating and docked
        def step_sidebar():
            c.find(key="sidebar-drawer")
            c.tap(key="toggle-sidebar")
            c.wait_gone("sidebar-drawer", timeout=8)
            c.shot("02-sidebar-hidden")
            # Hover left edge of window to reveal floating sidebar.
            c.act("move", c.place[0] + 2, c.place[1] + 320, 0.35)
            c.act("wait", 0.7)
            c.find(key="sidebar-drawer", timeout=6)
            c.shot("03-sidebar-floating")
            # Dock sidebar again via toggle button.
            c.tap(key="toggle-sidebar")
            c.act("move", c.place[0] + 700, c.place[1] + 420, 0.25)
            c.act("wait", 0.8)
            c.find(key="sidebar-drawer", timeout=5)
            c.shot("04-sidebar-docked")
            return "docked -> hidden -> floating -> docked"

        run_step("02-sidebar-floating-and-docked", step_sidebar)

        # 3. Drag of a project
        def step_drag_project():
            a = c.find(key="project-*alpha*")
            b = c.find(key="project-*beta*")
            upper, lower = (a, b) if a["rect"][1] < b["rect"][1] else (b, a)
            sx, sy = c.screen_pt(lower, 0.5, 0.5)
            tx, ty = c.screen_pt(upper, 0.5, 0.25)
            c.act("move", sx, sy, 0.3)
            c.act("down", 1)
            c.act("wait", 0.2)
            c.act("move", tx, ty, 0.6)
            c.act("wait", 0.35)
            c.shot("05a-project-dragging")
            c.act("up", 1)
            c.rest()
            time.sleep(0.6)
            c.shot("05-project-dragged")
            a2 = c.find(key=upper["key"])
            b2 = c.find(key=lower["key"])
            if not (b2["rect"][1] < a2["rect"][1]):
                raise RuntimeError(
                    f"order did not swap: {lower['key']} y={b2['rect'][1]} vs {upper['key']} y={a2['rect'][1]}"
                )
            return f"swapped {lower['key']} (y={b2['rect'][1]:.0f}) above {upper['key']} (y={a2['rect'][1]:.0f})"

        run_step("03-drag-project", step_drag_project)

        # 4. Menus (context menu + native macOS menu bar)
        def step_menus():
            c.tap(key="project-*alpha*")
            time.sleep(0.4)
            c.right_click(key="project-*alpha*")
            c.find(key="project-menu-*", timeout=6)
            c.shot("06-context-menu")
            c.act("key", KEYS["Escape"], [])
            c.rest()
            c.wait_gone("project-menu-*", timeout=5)
            # Native macOS menu bar: File -> New terminal
            c.act("menu", c.proc.pid, "File", "New terminal")
            c.rest()
            time.sleep(1.5)
            return "context menu opened/closed + File->New terminal invoked"

        run_step("04-menus", step_menus)

        # 5. Terminal with typing and scrolling
        def step_terminal():
            term = c.find(key="screen", timeout=12)
            sx, sy = c.screen_pt(term, 0.5, 0.5)
            c.act("move", sx, sy, 0.25)
            c.act("down", 1)
            c.act("wait", 0.05)
            c.act("up", 1)
            time.sleep(0.8)
            c.act("type", 'seq -f "LINE_%04g_SCROLL" 1 300; echo "TYPED_OK_RUNE"')
            c.act("key", KEYS["Enter"], [])
            time.sleep(2.5)
            typed_png = c.shot("07-terminal-typed")
            ocr = " | ".join(r["text"] for r in hand_json("words", typed_png))
            if "TYPED_OK_RUNE" not in ocr and "LINE_0300" not in ocr and "SCROLL" not in ocr:
                raise RuntimeError(f"typed output not recognized in OCR: {ocr[:300]}")
            c.act("move", sx, sy, 0.15)
            c.act("wheel", 420)
            time.sleep(0.7)
            scrolled_png = c.shot("08-terminal-scrolled")
            diff = hand_json("differs", typed_png, scrolled_png, SCALE, json.dumps([term["rect"]]))[0]
            ocr_scrolled = " | ".join(r["text"] for r in hand_json("words", scrolled_png))
            scrolled_ok = diff > 0.005 and "TYPED_OK_RUNE" not in ocr_scrolled
            if not scrolled_ok:
                raise RuntimeError(f"terminal did not visually scroll (diff={diff:.4f}, ocr={ocr_scrolled[:200]})")
            c.act("wheel", -600)
            time.sleep(0.4)
            return f"typed verified + scrolled up (diff={diff:.2%})"

        run_step("05-terminal-typing-and-scrolling", step_terminal)

        # 6. Chat
        def step_chat():
            if not c.has(key=WORLD["sessionRowKey"]):
                c.tap(key="project-*alpha*", timeout=10)
                time.sleep(0.5)
            c.tap(key=WORLD["sessionRowKey"], timeout=10)
            time.sleep(1.0)
            if not c.has(key="chat-field-*"):
                if c.has(key=WORLD["paneChatKey"]):
                    c.tap(key=WORLD["paneChatKey"])
                elif c.has(key="pane-chat-*"):
                    c.tap(key="pane-chat-*")
                else:
                    c.act("menu", c.proc.pid, "View", "Switch between terminal and chat")
                time.sleep(1.0)
            c.find(text="Alpha summary ready", timeout=12)
            c.tap(key="chat-field-*", timeout=10)
            c.act("type", "Check the Mermaid diagram")
            c.act("key", KEYS["Enter"], [])
            c.find(text="Verified the Mermaid diagram", timeout=35)
            c.shot("09-chat-reply")
            return "sent message and received fake-model reply"

        run_step("06-chat", step_chat)

        # Helper to open a panel tab reliably.
        def open_panel_tab(tab_key, label):
            if not c.has(key="panel-bar"):
                c.tap(key="toggle-panel")
                time.sleep(0.6)
            if c.has(key=tab_key):
                c.tap(key=tab_key)
                return
            c.tap(key="panel-add-button")
            time.sleep(0.4)
            c.tap(text=label)

        # 7. Changes
        def step_changes():
            open_panel_tab("tab-changes", "Changes")
            c.find(text="app.ts", timeout=12)
            time.sleep(0.6)
            c.shot("10-changes")
            return "Changes tab shows git diff for src/app.ts"

        run_step("07-changes", step_changes)

        # 8. Markdown file with Mermaid
        def step_markdown():
            open_panel_tab("tab-files", "Files")
            time.sleep(0.6)
            if not c.has(key="README.md"):
                if c.has(key="files-toggle-tree"):
                    c.tap(key="files-toggle-tree")
                    time.sleep(0.5)
            c.tap(key="README.md", timeout=12)
            c.find(key="file-document", timeout=12)
            time.sleep(2.0)
            md_png = c.shot("11-markdown-mermaid")
            c.dump_tree("11-markdown-mermaid")
            ocr = " | ".join(r["text"] for r in hand_json("words", md_png))
            mermaid_seen = any(w in ocr for w in ("Request", "Valid", "Render", "Retry"))
            if not mermaid_seen:
                raise RuntimeError(f"Mermaid nodes not seen in OCR: {ocr[:350]}")
            return "file-document + Mermaid flowchart rendered"

        run_step("08-markdown-with-mermaid", step_markdown)

        # 9. Web page in Files (real macOS WKWebView)
        def step_web_page():
            if not c.has(key="site/index.html"):
                if not c.has(key="site") and c.has(key="files-toggle-tree"):
                    c.tap(key="files-toggle-tree")
                    time.sleep(0.5)
                c.tap(key="site", timeout=10)
                time.sleep(0.5)
            c.tap(key="site/index.html", timeout=10)
            page_el = c.find(key="file-page", timeout=12)
            time.sleep(3.0)
            web_png = c.shot("12-web-page-files")
            rx, ry, rw, rh = page_el["rect"]
            luma = hand_json("luma", web_png, SCALE, rx, ry, rw, rh)
            ocr = " | ".join(r["text"] for r in hand_json("words", web_png))
            if luma["vividBlue"] < 500 or ("Live Web" not in ocr) or ("Preview" not in ocr):
                raise RuntimeError(f"WKWebView check failed: luma={luma} ocr={ocr[:300]}")
            return f"WKWebView rendered Live Web Preview (vividBlue={luma['vividBlue']} px)"

        run_step("09-web-page-in-files", step_web_page)

        # 10. Question in Attention
        def step_attention():
            c.tap(key="attention", timeout=10)
            c.find(text="Ship the Rune upgrade to beta?", timeout=12)
            time.sleep(0.6)
            c.shot("13-attention-question")
            return "Attention shows open question"

        run_step("10-question-in-attention", step_attention)

        # 11. Menu bar icon
        def step_menu_bar():
            icon = None
            end = time.monotonic() + 12
            while time.monotonic() < end:
                icon = probe_status(c.proc.pid, baseline_bar, bar_rect)
                if icon:
                    break
                time.sleep(0.3)
            if not icon:
                raise RuntimeError("status bar icon not found")
            c.shot("14a-menu-bar-strip", [max(0, sw - 380), 0, 380, 44])
            c.act("move", icon["x"] + icon["w"] / 2, icon["y"] + icon["h"] / 2, 0.2)
            c.act("down", 1)
            c.act("wait", 0.05)
            c.act("up", 1)
            panel = wait_overlay(c.proc.pid, True, timeout=10)
            time.sleep(0.6)
            panel_rect = [
                max(0, panel["x"] - 24),
                0,
                min(sw, panel["w"] + 48),
                min(sh, panel["y"] + panel["h"] + 24),
            ]
            panel_png = c.shot("14b-menu-bar-panel", panel_rect)
            ocr = " | ".join(r["text"] for r in hand_json("words", panel_png))
            c.act("key", KEYS["Escape"], [])
            wait_overlay(c.proc.pid, False, timeout=8)
            if "Ship the Rune" not in ocr and "Waiting for you" not in ocr:
                raise RuntimeError(f"menu bar panel OCR unexpected: {ocr[:250]}")
            return f"icon={icon} panel={panel['w']:.0f}x{panel['h']:.0f}"

        run_step("11-menu-bar-icon", step_menu_bar)

        # 12. Dialog
        def step_dialog():
            c.tap(key="add-project", timeout=10)
            c.find(key="folder-chooser-input", timeout=10)
            time.sleep(0.4)
            c.shot("15-dialog-light")
            c.act("key", KEYS["Escape"], [])
            c.rest()
            c.wait_gone("folder-chooser-input", timeout=6)
            return "Add project dialog opened and closed"

        run_step("12-dialog", step_dialog)
    finally:
        c.close()

    # 13. Dark theme (plus dark menu bar panel)
    set_macos_dark(True)
    dark_bar_base = OUT / "16-baseline-bar-dark.png"
    sp.run(["screencapture", "-x", "-R" + ",".join(f"{v:.0f}" for v in bar_rect), str(dark_bar_base)], check=True)
    cd = Client("dark", WORLD["env"])
    try:
        def step_dark():
            cd.find(key="sidebar-lists", timeout=15)
            cd.tap(key="project-*alpha*", timeout=10)
            time.sleep(1.0)
            dark_png = cd.shot("16-dark-main")
            l_light = hand_json("luma", light_shot)["meanLuma"] if light_shot else 255.0
            l_dark = hand_json("luma", dark_png)["meanLuma"]
            if not (l_dark < 85 and l_light - l_dark > 100):
                raise RuntimeError(f"theme luminance unexpected: light={l_light:.1f} dark={l_dark:.1f}")
            icon = None
            end = time.monotonic() + 12
            while time.monotonic() < end:
                icon = hand_json("status", cd.proc.pid)
                if icon:
                    break
                time.sleep(0.3)
            print(f"[dark] status icon={icon} all_windows={hand_json('windows', cd.proc.pid)}", flush=True)
            cd.shot("16b-dark-menubar-strip", [max(0, sw - 380), 0, 380, 44])
            if not icon:
                raise RuntimeError("dark mode status bar icon not found via AX/CG")
            cd.act("move", icon["x"] + icon["w"] / 2, icon["y"] + icon["h"] / 2, 0.2)
            cd.act("wait", 0.1)
            cd.act("down", 1)
            cd.act("wait", 0.08)
            cd.act("up", 1)
            try:
                panel = wait_overlay(cd.proc.pid, True, timeout=10)
            except Exception:
                cd.shot("16c-dark-after-click-full", [0, 0, sw, sh])
                raise
            time.sleep(0.5)
            cd.shot(
                "17-dark-menu-bar",
                [max(0, panel["x"] - 24), 0, min(sw, panel["w"] + 48), min(sh, panel["y"] + panel["h"] + 24)],
            )
            cd.act("key", KEYS["Escape"], [])
            wait_overlay(cd.proc.pid, False, timeout=8)
            return f"light luma={l_light:.1f}, dark luma={l_dark:.1f}, dark menu bar icon={icon} panel={panel['w']:.0f}x{panel['h']:.0f}"

        run_step("13-light-and-dark", step_dark)
    finally:
        cd.close()
        set_macos_dark(False)

    (OUT / "results.txt").write_text("\n".join(results) + "\n")
    (OUT / "results.json").write_text(json.dumps(step_details, indent=2) + "\n")
    sys.exit(1 if any(not s["ok"] for s in step_details) else 0)


if __name__ == "__main__":
    main()
