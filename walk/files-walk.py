import json, os, subprocess, time, traceback

from ui import DOWN, ESC, HOME, OUT, click, find_window, go, key, place, pt, sh, shot, start_app, wake, win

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


def named(name):
    rows = [r for r in wake() if r["name"] == name and r["x"] - win["x"] > 255]
    return rows[0] if rows else None


def press(x, y):
    go(win["x"] + x, win["y"] + y)
    pt("path", "down", "up")
    time.sleep(0.9)


def ocr_tree(picture, *needles):
    words = ocr_words(picture)
    for needle in needles:
        want = needle.lower()
        for word in words:
            if want == word["text"].lower() and word["x"] > 1300:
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


def menu_files(picture):
    text = words_of(picture)
    hit = ocr_at(picture, "Files")
    return hit, "files" in text.lower()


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
    key(ESC)
    time.sleep(0.6)
    shot(f"{PHASE}-00-open", keep=True)
    opened = words_of(f"{PHASE}-00-open")
    if "welcome" in opened.lower():
        note("   Welcome to Vibest still open after Escape")
        failed.append("welcome after escape")
        press(986, 266)
        time.sleep(0.6)
        shot(f"{PHASE}-00-closed", keep=True)
        words_of(f"{PHASE}-00-closed")
    go(win["x"] + 530, win["y"] + 650)
    time.sleep(1)
    press(1479, 26)
    shot(f"{PHASE}-01-plus", keep=True)
    hit, opened = menu_files(f"{PHASE}-01-plus")
    menu = f"{PHASE}-01-plus"
    if opened:
        note("   one press opened the menu")
    else:
        note("   one press did not open the menu")
        failed.append("plus once")
        press(1479, 26)
        menu = f"{PHASE}-01-plus-again"
        shot(menu, keep=True)
        hit, opened = menu_files(menu)
    if hit:
        click(hit)
    else:
        failed.append("files menu")
    time.sleep(1)
    shot(f"{PHASE}-02-files", keep=True)
    text = words_of(f"{PHASE}-02-files")
    if not ocr_at(f"{PHASE}-02-files", "Files") and "uncommitted" not in text.lower():
        failed.append("files tab")
    if "new" not in text.lower() and "part-0" not in text.lower() and "part-o" not in text.lower():
        failed.append("files list")
    press(1392, 139)
    time.sleep(0.6)
    shot(f"{PHASE}-03-new", keep=True)
    words_of(f"{PHASE}-03-new")
    press(1415, 168)
    time.sleep(0.8)
    shot(f"{PHASE}-04-part-0", keep=True)
    text = words_of(f"{PHASE}-04-part-0")
    if "file-000" not in text.lower().replace(" ", "") and "file-001" not in text.lower().replace(" ", ""):
        failed.append("part-0 files")
    hit = ocr_tree(f"{PHASE}-04-part-0", "file-001.txt", "file-001")
    if hit:
        click(hit)
        time.sleep(0.4)
    else:
        failed.append("file-001")
    shot(f"{PHASE}-05-file-001", keep=True)
    words_of(f"{PHASE}-05-file-001")
    for _ in range(3):
        key(DOWN)
    shot(f"{PHASE}-06-down", keep=True)
    words_of(f"{PHASE}-06-down")
    found = named("Files")
    if found:
        click(found)
    else:
        tab = ocr_at(f"{PHASE}-06-down", "Files")
        if tab:
            click(tab)
        else:
            failed.append("files tab")
    time.sleep(0.6)
    shot(f"{PHASE}-07-files-tab", keep=True)
    words_of(f"{PHASE}-07-files-tab")
    go(win["x"] + 1200, win["y"] + 400)
    pt("scroll", "-240")
    time.sleep(0.6)
    shot(f"{PHASE}-08-wheel", keep=True)
    words_of(f"{PHASE}-08-wheel")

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
