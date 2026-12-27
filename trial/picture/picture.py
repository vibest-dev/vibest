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
    end = time.time() + 240
    while time.time() < end:
        now = states()
        done = all(now.get(t, (0, 0))[1] == "completed" for t in ("Cart", "Payment", "Fast checkout"))
        busy = all(now.get(t, (0,))[0] == "running" for t in ("Checkout page", "Order emails", "Speed test", "Catalog", "Load test"))
        if done and busy and now.get("Delivery day", (0, 0, None))[2]:
            break
        time.sleep(3)
    for title, state in states().items():
        print("  ", title, state)


def resize(part, px):
    sh("herdr-app", "do", "layout.resize", "--id", part, "--px", px)


# Herdr says in the lower right corner that it was updated; the x there has no name that can be read.
def close_the_note():
    go(win["x"] + win["w"] - 36, win["y"] + win["h"] - 33, hold=600)
    pt("path", "down", "up")
    time.sleep(1)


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
    close_the_note()
    for _ in range(5):
        if show("first look"):
            break
        print("   nothing has a name yet:", ax.said)
        time.sleep(3)


@step("3 the conversations")
def _():
    start("shop", "claude", "Fast checkout\nCheckout takes 5 seconds. Find the causes and have them fixed, one agent for each.")
    scene_is_ready()
    # Names can be read only while nothing on the screen moves, so the conversation that rests is opened before others work.
    click(row("Project shop"), dx=60)
    time.sleep(2)
    start("shop", "opencode", "Plant photos\nMake the photos of the plants smaller.")
    start("api", "pi", "Stock levels\nShow how many plants are left.")
    start("api", "grok", "Price list\nWrite the prices of this week into the list.")
    start("help", "claude", "Help pages\nAnswer the questions people ask most.")
    time.sleep(20)
    show("all at work")
    shot("1-at-work")


@step("4 the window")
def _():
    resize("sidebar", 236)
    resize("right-panel", 415)
    for project, member in (("api", "Price list"), ("shop", "Plant photos")):
        for _ in range(3):
            if any(member in r["name"] for r in side_rows()):
                break
            click(row(f"Project {project}"), dx=60)
            away()
    click(side("Fast checkout"))
    time.sleep(2)
    click(at("Agents"))
    time.sleep(1)
    show("unfolded")
    shot("2-unfolded")


@step("5 the question")
def _():
    go(win["x"] + 430, win["y"] + 400)
    pt("path", "down", "up")
    time.sleep(90)
    typed(QUESTION)
    key(ENTER)
    time.sleep(18)
    shot("3-answer")


@step("6 the picture")
def _():
    for side_px, right_px in ((230, 415), (234, 415), (238, 415)):
        resize("sidebar", side_px)
        resize("right-panel", right_px)
        time.sleep(3)
        shot(f"picture-{side_px}-{right_px}")
    print("   ", sh("herdr-app", "status")[:600])
    print("   names", [r["name"][:80] for r in ax()])


sh("herdr-app", "do", "app.quit")
sys.exit(1 if failed else 0)
