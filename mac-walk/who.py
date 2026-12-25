# who.py: why a real click on a tab of the right side does nothing. In trial.py's first state: one project and its right side.
import os, subprocess, sys, time
sys.argv = [sys.argv[0], "none"]
source = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "trial.py")).read()
exec(source.split('tap("project-" + SHOP)\nLINE')[0])
names = {}
PID = open("/tmp/split-client.pid").read().strip()
def hand(*all): return subprocess.run([MOUSE, *map(str, all)], capture_output=True, text=True).stdout.strip()
def whole(name): subprocess.run(["screencapture", "-x", "%s/%s.png" % (SHOTS, name)])
def click_at(x, y): hand("drag", x, y, x, y); hand("up", x, y); time.sleep(0.8)
def go(title):
    window = [int(v) for v in hand("window", PID).split()[:4]]; print("==", title, "| the window:", window, flush=True)
    for key in ("tab-issues", "tab-agents", "tab-overview"):
        tap("tab-overview" if key != "tab-overview" else "tab-issues"); time.sleep(0.3)
        r = bounds(key); x, y = window[0] + r[0] + r[2] * 0.4, window[1] + r[1] + r[3] / 2
        print("-- a click on", key, r, "at", round(x), round(y), "of the screen; there:"); print(hand("at", x, y))
        click_at(x, y); print("   after it:", shown(), "| the window:", hand("window", PID), "|", hand("at", x, y).split("\n")[-1], flush=True)
        for dy in (8, -8): click_at(x, y + dy); print("   again", dy, "points lower:", shown(), flush=True)
    rows = of("tab-"); second = sorted(rows, key=lambda k: rows[k][0])[1]; r = rows[second]; x, y = window[0] + r[0] + 20, window[1] + r[1] + 14
    click_at(x, y); print("-- a click on the second terminal at", round(x), round(y), "selected:", "selected" in (page()["tab-" + second].get("states") or []), flush=True)
tap("project-" + SHOP); time.sleep(1)
whole("who-1-as-it-is"); go("as it is")
subprocess.run(["killall", "NotificationCenter"], capture_output=True); time.sleep(2); whole("who-2-without-notes"); go("without the notes of the system")
subprocess.run(os.environ["PLACE"].split() + [PID, "-420", "40", "1400", "780"]); time.sleep(2); whole("who-3-further-left"); go("the window further left")
subprocess.run(os.environ["PLACE"].split() + [PID, "20", "100", "1400", "700"]); time.sleep(2); whole("who-4-lower"); go("the window lower")
print("WHO DONE")
