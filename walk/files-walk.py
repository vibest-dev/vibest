import json, os, subprocess, time, traceback

from ui import HOME, OUT, click, click_name, find_window, place, pt, row, see, sh, shot, start_app, wake, win

PHASE = os.environ["PHASE"]
TARGET = os.environ["TARGET"]
ROOT = os.environ.get("GITHUB_WORKSPACE", os.getcwd())
APP = f"{HOME}/.config/herdr-app"
SHOP = f"{HOME}/shop"
failed = []


def note(line):
    print(line, flush=True)
    with open(f"{OUT}/{PHASE}.log", "a") as log:
        log.write(line + "\n")


def shell(line, cwd=None, wait=120):
    note("   $ " + line)
    done = subprocess.run(["bash", "-c", line], cwd=cwd or HOME, capture_output=True, text=True, timeout=wait, stdin=subprocess.DEVNULL)
    said = (done.stdout + done.stderr).strip()
    if said:
        note("   " + said[:4000].replace("\n", "\n   "))
    if done.returncode:
        note(f"   [exit {done.returncode}]")
    return done.returncode, said


def words_of(picture):
    path = f"{OUT}/{picture}.png"
    if not os.path.exists(path):
        return ""
    said = sh("tesseract", path, "stdout")
    note("   ocr " + picture + " | " + " ".join(said.split())[:500])
    return said


def install_layout():
    dist = f"{ROOT}/apps/vibest-herdr-app-layout/dist"
    for part in ("layouts", "themes"):
        sh("rm", "-rf", f"{APP}/{part}")
        sh("cp", "-R", f"{dist}/{part}", f"{APP}/")
    os.makedirs(f"{APP}/mods", exist_ok=True)
    for name in os.listdir(f"{dist}/mods"):
        sh("rm", "-rf", f"{APP}/mods/{name}")
        sh("cp", "-R", f"{dist}/mods/{name}", f"{APP}/mods/{name}")
    keys = json.load(open(f"{dist}/keys.json"))
    path = f"{APP}/keys.json"
    known = json.load(open(path)) if os.path.exists(path) else {}
    known["layout:vibest"] = keys["layout:vibest"]
    json.dump(known, open(path, "w"), indent=2)
    sh("herdr-app", "do", "layout.switch", "--name", "vibest")
    time.sleep(3)


def ocr_words(picture):
    path = f"{OUT}/{picture}.png"
    if not os.path.exists(path):
        return []
    said = sh("tesseract", path, "stdout", "tsv")
    rows = []
    for line in said.splitlines()[1:]:
        parts = line.split("\t")
        if len(parts) < 12:
            continue
        text = parts[11].strip()
        if text:
            rows.append({"text": text, "x": int(parts[6]), "y": int(parts[7]), "w": int(parts[8]), "h": int(parts[9])})
    return rows


def ocr_at(picture, needle):
    words = ocr_words(picture)
    want = needle.lower()
    for word in words:
        if want == word["text"].lower():
            return {
                "name": needle,
                "x": win["x"] + word["x"],
                "y": win["y"] + word["y"],
                "w": max(24, word["w"]),
                "h": max(18, word["h"]),
                "role": "button",
                "on": False,
            }
    return None


OPENED = 0


def named(name):
    rows = [r for r in wake() if r["name"] == name and r["x"] - win["x"] > 255]
    return rows[0] if rows else None


def click_ocr(picture, *needles):
    for needle in needles:
        hit = ocr_at(picture, needle)
        if hit:
            click(hit)
            return True
    return False


def open_tab(name):
    global OPENED
    OPENED += 1
    tag = f"{PHASE}-open{OPENED}-{name}"
    shot(f"{tag}-look", keep=True)
    found = named(name)
    if found:
        click(found)
        time.sleep(0.8)
        return
    add = named("Add panel tab")
    if not add:
        add = {"name": "Add panel tab", "x": win["x"] + win["w"] - 62, "y": win["y"] + 27, "w": 24, "h": 24, "role": "button", "on": False}
        issues = ocr_at(f"{tag}-look", "Issues")
        if issues:
            add = {"name": "Add panel tab", "x": issues["x"] + issues["w"] + 18, "y": issues["y"], "w": 24, "h": 24, "role": "button", "on": False}
    click(add)
    time.sleep(0.6)
    shot(f"{tag}-add", keep=True)
    item = ocr_at(f"{tag}-add", name)
    if not item:
        issues = ocr_at(f"{tag}-look", "Issues")
        if issues:
            click({"name": "Add panel tab", "x": issues["x"] + issues["w"] + 18, "y": issues["y"], "w": 24, "h": 24, "role": "button", "on": False})
            time.sleep(0.6)
            shot(f"{tag}-add-again", keep=True)
            item = ocr_at(f"{tag}-add-again", name)
    if item:
        click(item)
        time.sleep(0.8)
        return
    click_name(name)


def fill_files():
    for part in range(10):
        folder = f"{SHOP}/new/part-{part}"
        os.makedirs(folder, exist_ok=True)
        for n in range(500):
            path = f"{folder}/file-{n:03d}.txt"
            with open(path, "w") as out:
                out.write("line\n" * ((n % 7) + 1))
    note("   wrote 5000 new files")


def git_count():
    most = 0
    end = time.time() + 20
    while time.time() < end:
        said = sh("bash", "-c", "ps -A -o comm= | awk '$1==\"git\"{n++} END{print n+0}'")
        try:
            most = max(most, int(said.strip() or "0"))
        except ValueError:
            pass
        time.sleep(0.2)
    return most


def walk():
    note(f"-- setup {PHASE} {TARGET}")
    os.makedirs(SHOP, exist_ok=True)
    shell("git init -q -b main && echo '# shop' > README.md && git add README.md && git -c user.name=Sam -c user.email=sam@fernway.example commit -q -m Start", cwd=SHOP)
    shell("vibest server start")
    shell("vibest project add", cwd=SHOP)
    fill_files()
    start_app()
    place()
    wide, high = map(int, pt("screen").split())
    pt("place", win["id"], min(1560, wide), min(860, high - 40))
    time.sleep(2)
    find_window()
    install_layout()
    shot(f"{PHASE}-00-open", keep=True)
    click(row("Project shop"), dx=60)
    time.sleep(2)
    shot(f"{PHASE}-01-shop", keep=True)

    open_tab("Files")
    time.sleep(1)
    shot(f"{PHASE}-02-files", keep=True)
    text = words_of(f"{PHASE}-02-files")
    if not ocr_at(f"{PHASE}-02-files", "Files") and "uncommitted" not in text.lower():
        open_tab("Files")
        time.sleep(1)
        shot(f"{PHASE}-02-files", keep=True)
        text = words_of(f"{PHASE}-02-files")
        if not ocr_at(f"{PHASE}-02-files", "Files") and "uncommitted" not in text.lower():
            failed.append("files tab")
    if "new" not in text.lower() and "part-0" not in text.lower() and "part-o" not in text.lower():
        failed.append("files list")
    opened = False
    try:
        click(see("new", start=True, wait=4))
        time.sleep(0.6)
        click(see("part-0", start=True, wait=4))
        time.sleep(0.8)
        opened = True
    except LookupError:
        shot(f"{PHASE}-02-files-tree", keep=True)
        if click_ocr(f"{PHASE}-02-files-tree", "new"):
            time.sleep(0.6)
            shot(f"{PHASE}-02-files-new", keep=True)
            opened = click_ocr(f"{PHASE}-02-files-new", "part-0", "part-o")
            time.sleep(0.8)
    if not opened:
        failed.append("open part-0")
    shot(f"{PHASE}-03-part-0", keep=True)
    text = words_of(f"{PHASE}-03-part-0")
    if "file-000" not in text.lower().replace(" ", ""):
        failed.append("part-0 files")

    open_tab("Changes")
    time.sleep(1)
    shot(f"{PHASE}-04-changes", keep=True)
    text = words_of(f"{PHASE}-04-changes")
    compact = text.lower().replace(",", "").replace(" ", "")
    if "5000" not in compact and "unstaged" not in text.lower():
        failed.append("changes 5000")
    most = git_count()
    note(f"   most git processes at once: {most}")
    with open(f"{OUT}/git-count.txt", "w") as out:
        out.write(f"most git {most}\n")
    shot(f"{PHASE}-05-changes-after", keep=True)

    open_tab("Agents")
    time.sleep(1)
    shot(f"{PHASE}-06-agents", keep=True)
    agents = words_of(f"{PHASE}-06-agents")
    note("   agents picture " + " ".join(agents.split())[:200])
    open_tab("Files")
    time.sleep(1)
    shot(f"{PHASE}-07-files-again", keep=True)
    # The number on the Agents tab must be readable while Files is shown.
    tab_text = words_of(f"{PHASE}-07-files-again")
    if "Agents" not in tab_text and "agents" not in tab_text.lower():
        failed.append("agents tab")

    status = sh("herdr-app", "status")
    note("   status " + status[:500])
    with open(f"{OUT}/status.txt", "w") as out:
        out.write(status + "\n")
    if "error" in status.lower() and "mod" in status.lower():
        failed.append("mod error")


try:
    walk()
except Exception as error:
    note("FAILED " + type(error).__name__ + " " + str(error)[:1800])
    note(traceback.format_exc())
    try:
        shot(f"{PHASE}-error", keep=True)
    except Exception:
        pass
    failed.append(str(error)[:200])

note("failed: " + ("; ".join(failed) if failed else "none"))
with open(f"{OUT}/{PHASE}-failed.txt", "w") as out:
    out.write("\n".join(failed) + "\n")
if failed:
    raise SystemExit(1)
