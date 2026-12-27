import re

from ui import *

APP = f"{HOME}/.config/herdr-app"
SITE = "https://github.com/vibest-dev/vibest/releases"
VERSION = "v0.0.9"
ISSUES = (
    "Checkout is slow with a full cart",
    "Payment signs in for every order",
    "Nobody sees that an order is on its way",
    "Show the delivery day",
    "Checkout waits for the order email",
    "Measure how long the checkout takes",
    "Every order reads the catalog",
    "Try ten orders at once",
)
QUESTION = "Checkout takes 5 seconds. What is the plan, and what is done?"


def shell(line, cwd=None, wait=300, keep=1500):
    print("   $", line[:300])
    done = subprocess.run(["bash", "-c", line], cwd=cwd or HOME, capture_output=True, text=True, timeout=wait, stdin=subprocess.DEVNULL)
    said = (done.stdout + done.stderr).strip()
    print("  ", said[:keep].replace("\n", "\n   "), f"[exit {done.returncode}]" if done.returncode else "")
    return said


def start(folder, program, words):
    done = subprocess.run(["vibest", "--runtime", "hc", "--harness", program, "--detach", "--", words], cwd=f"{HOME}/{folder}", capture_output=True, text=True, timeout=120, stdin=subprocess.DEVNULL)
    print("   started", folder, program, words.split("\n")[0], (done.stdout + done.stderr).strip()[-300:])


def listed(folder):
    return json.loads(sh("vibest", "ls", "--all", cwd=f"{HOME}/{folder}"))["data"]


def states():
    return {s["title"]: (s["state"], (s.get("execution") or {}).get("outcome"), s.get("needs")) for s in listed("shop")}


def scene_is_ready():
    end = time.time() + 300
    while time.time() < end:
        now = states()
        done = all((now.get(t) or (0, 0))[1] == "completed" for t in ("Cart", "Payment", "Faster checkout"))
        if done and (now.get("Delivery day") or (0, 0, None))[2] and len(now) >= 14:
            break
        time.sleep(3)
    for title, state in states().items():
        print("  ", title, state)


def resize(part, px):
    sh("herdr-app", "do", "layout.resize", "--id", part, "--px", px)


# Herdr says things in the lower right corner; a click on the x takes them away.
def no_toast():
    for _ in range(6):
        low = [r for r in ax() if r["x"] - win["x"] > win["w"] * 0.5 and r["y"] - win["y"] > win["h"] - 110]
        print("   lower right", [(r["role"], r["name"][:60]) for r in low])
        close = next((r for r in low if re.fullmatch(r"(?i)close|dismiss|×|x|close notification", r["name"].strip())), None)
        if close is None:
            return
        click(close)


@step("1 install")
def _():
    shell(f"curl -fsSL {SITE}/download/{VERSION}/install.sh | sh")
    shell("vibest --version; vibest doctor", keep=2500)


@step("2 the layout and the projects")
def _():
    start_app()
    place()
    new = "/tmp/picture/layout"
    shell(f"git clone -q --depth 1 --branch {VERSION} https://github.com/vibest-dev/vibest-herdr-app-layout {new}")
    for part in ("layouts", "mods", "themes"):
        sh("cp", "-R", f"{new}/{part}", f"{APP}/")
    mine = json.load(open(f"{new}/keys.json"))
    path = f"{APP}/keys.json"
    keys = json.load(open(path)) if os.path.exists(path) else {}
    keys["layout:vibest"] = mine["layout:vibest"]
    json.dump(keys, open(path, "w"), indent=2)
    for p in ("shop", "api", "help"):
        shell("vibest project add", cwd=f"{HOME}/{p}")
    for title in ISSUES:
        sh("vibest", "issue", "create", title, "--status", "in_progress", cwd=f"{HOME}/shop")
    shell("herdr-app do layout.switch --name vibest")
    time.sleep(3)
    place()


@step("3 the conversations")
def _():
    start("api", "pi", "Stock levels\nShow how many plants are left.")
    start("api", "grok", "Price list\nWrite the prices of this week into the list.")
    start("help", "claude", "Help pages\nAnswer the questions people ask most.")
    start("shop", "opencode", "Plant photos\nMake the photos of the plants smaller.")
    start("shop", "claude", "Faster checkout\nCheckout takes 5 seconds. Find the causes and have them fixed, one agent for each.")
    scene_is_ready()
    show("all at work")
    shot("1-at-work")


@step("4 the window")
def _():
    for project, member in (("api", "Price list"), ("shop", "Plant photos")):
        for _ in range(3):
            if any(member in r["name"] for r in side_rows()):
                break
            click(row(f"Project {project}"), dx=60)
            away()
    resize("right-panel", 398)
    click(side("Faster checkout"))
    time.sleep(2)
    show("unfolded")
    shot("2-unfolded")


@step("5 the question")
def _():
    go(win["x"] + 430, win["y"] + 400)
    pt("path", "down", "up")
    typed(QUESTION)
    key(ENTER)
    time.sleep(8)
    no_toast()
    shot("3-answer")


@step("6 the picture")
def _():
    for side_px, right_px in ((256, 398), (240, 414), (256, 390)):
        resize("sidebar", side_px)
        resize("right-panel", right_px)
        time.sleep(3)
        no_toast()
        shot(f"picture-{side_px}-{right_px}")
    print("   ", sh("herdr-app", "status")[:600])
    print("   names", [r["name"][:80] for r in ax()])


sh("herdr-app", "do", "app.quit")
