"""A/B probe comparing old (541725757) vs new (cce1a4789) menu bar overlay in light and dark mode."""
import json
import socket
import subprocess as sp
import sys
import time
from pathlib import Path

HERE = Path(__file__).parent
OLD_APP = Path(sys.argv[1])
NEW_APP = Path(sys.argv[2])
WORLD = json.loads(Path(sys.argv[3]).read_text())
OUT = Path(sys.argv[4])
OUT.mkdir(parents=True, exist_ok=True)
SOCKET = "/tmp/probe-tray.sock"


def hand(*args):
    return sp.run([str(HERE / "hand"), *map(str, args)], check=True, capture_output=True, text=True).stdout.strip()


def hand_json(*args):
    return json.loads(hand(*args))


def set_dark(dark: bool):
    val = "true" if dark else "false"
    sp.run(
        ["osascript", "-e", f'tell application "System Events" to tell appearance preferences to set dark mode to {val}'],
        check=False,
    )
    time.sleep(0.8)


def run_case(label: str, app: Path, theme: str, mac_dark: bool):
    set_dark(mac_dark)
    client = next(Path(app, "Contents/MacOS").iterdir())
    Path(SOCKET).unlink(missing_ok=True)
    log = (OUT / f"{label}.log").open("w")
    proc = sp.Popen([str(client), "--theme", theme, "--inspect-socket", SOCKET], env=WORLD["env"], stdout=log, stderr=log)
    play = sp.Popen([str(HERE / "hand"), "play"], stdin=sp.PIPE, stdout=sp.PIPE, text=True)

    def act(*what):
        play.stdin.write(json.dumps(what) + "\n")
        play.stdin.flush()
        assert play.stdout.readline().strip() == "ok"

    try:
        for _ in range(80):
            try:
                with socket.socket(socket.AF_UNIX) as s:
                    s.settimeout(5)
                    s.connect(SOCKET)
                    s.sendall(b'{"jsonrpc":"2.0","id":1,"method":"tree","params":{}}\n')
                    s.makefile().readline()
                break
            except OSError:
                time.sleep(0.3)
        time.sleep(2.0)
        hand("front", proc.pid)
        hand("place", proc.pid, 20, 40, 1400, 840)
        time.sleep(1.0)
        icon = None
        for _ in range(40):
            icon = hand_json("status", proc.pid)
            if icon:
                break
            time.sleep(0.25)
        before_all = hand_json("all-windows", proc.pid)
        print(f"[{label}] pid={proc.pid} icon={icon}", flush=True)
        print(f"[{label}] BEFORE all-windows={before_all}", flush=True)
        sp.run(["screencapture", "-x", "-R1060,0,380,44", str(OUT / f"{label}-bar-before.png")], check=True)
        if not icon:
            print(f"[{label}] NO ICON", flush=True)
            return False
        act("move", icon["x"] + icon["w"] / 2, icon["y"] + icon["h"] / 2, 0.2)
        act("wait", 0.1)
        act("down", 1)
        act("wait", 0.06)
        act("up", 1)
        found = None
        for i in range(40):
            wins = hand_json("windows", proc.pid)
            ov = [w for w in wins if w["layer"] > 25 and w["w"] >= 200 and w["h"] >= 40 and w["alpha"] > 0]
            if ov:
                found = ov[0]
                break
            time.sleep(0.15)
        after_all = hand_json("all-windows", proc.pid)
        print(f"[{label}] AFTER overlay={found}", flush=True)
        print(f"[{label}] AFTER all-windows={after_all}", flush=True)
        sp.run(["screencapture", "-x", "-R0,0,1440,900", str(OUT / f"{label}-after-full.png")], check=True)
        if found:
            sp.run(
                [
                    "screencapture",
                    "-x",
                    f"-R{max(0, found['x'] - 24):.0f},0,{min(1440, found['w'] + 48):.0f},{min(900, found['y'] + found['h'] + 24):.0f}",
                    str(OUT / f"{label}-panel.png"),
                ],
                check=True,
            )
            act("key", 53, [])
            time.sleep(0.5)
        return found is not None
    finally:
        try:
            act("key", 12, ["cmd"])
            proc.wait(timeout=10)
        except Exception:
            proc.terminate()
            try:
                proc.wait(timeout=5)
            except Exception:
                proc.kill()
        play.stdin.close()
        play.wait(timeout=5)
        log.close()
        time.sleep(1.0)


def main():
    summary = {}
    for name, app, theme, dark in [
        ("01-old-light", OLD_APP, "light", False),
        ("02-old-dark-after-light", OLD_APP, "dark", True),
        ("03-new-light", NEW_APP, "light", False),
        ("04-new-dark-after-light", NEW_APP, "dark", True),
        ("05-new-dark-fresh", NEW_APP, "dark", True),
        ("06-new-dark-theme-light-os", NEW_APP, "dark", False),
    ]:
        summary[name] = run_case(name, app, theme, dark)
    set_dark(False)
    print("SUMMARY:", json.dumps(summary, indent=2), flush=True)
    (OUT / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")


if __name__ == "__main__":
    main()
