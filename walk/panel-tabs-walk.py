import json, os, subprocess, time, traceback

from ui import ESC, HOME, OUT, ax, click, find_window, go, key, place, pt, row, sh, shot, start_app, typed, win

PHASE = os.environ["PHASE"]
TARGET = os.environ["TARGET"]
ROOT = os.environ.get("GITHUB_WORKSPACE", os.getcwd())
APP = f"{HOME}/.config/herdr-app"
SHOP = f"{HOME}/shop"
LONG = "this-is-a-very-long-file-name-that-should-end-in-an-ellipsis-on-the-tab.txt"
failed = []
WIDE = 1300
HIGH = 860


def note(line):
    print(line, flush=True)
    with open(f"{OUT}/{PHASE}.log", "a") as log:
        log.write(line + "\n")


def shell(line, cwd=None, wait=60):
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


def ocr_at(picture, needle, start=False, left=0, top=0, bottom=860):
    want = needle.lower()
    for word in ocr_words(picture):
        text = word["text"].lower()
        fits = text.startswith(want) if start else text == want
        if fits and word["x"] >= left and top <= word["y"] <= bottom:
            return word["x"] + max(8, word["w"] // 2), word["y"] + max(8, word["h"] // 2)
    return None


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


def start_model():
    log = open(f"{OUT}/model.log", "a")
    env = os.environ.copy()
    env["MODEL_LOG"] = f"{OUT}/model.log"
    subprocess.Popen(["node", f"{os.environ['WALK']}/model.mjs"], stdout=log, stderr=log, env=env, start_new_session=True)
    time.sleep(0.5)


def prepare_pi():
    folder = f"{HOME}/.pi/agent"
    os.makedirs(folder, exist_ok=True)
    with open(f"{folder}/settings.json", "w") as out:
        json.dump({"defaultProvider": "local", "defaultModel": "local", "quietStartup": True}, out)
    with open(f"{folder}/models.json", "w") as out:
        json.dump(
            {
                "providers": {
                    "local": {
                        "baseUrl": "http://127.0.0.1:8931/v1",
                        "apiKey": "none",
                        "api": "openai-completions",
                        "models": [{"id": "local", "contextWindow": 200000, "maxTokens": 8000}],
                    }
                }
            },
            out,
        )
    with open(f"{folder}/trust.json", "w") as out:
        json.dump({os.path.realpath(SHOP): True}, out)
    os.environ["PI_CODING_AGENT_DIR"] = folder
    os.environ["PI_SKIP_VERSION_CHECK"] = "1"
    os.environ["PI_OFFLINE"] = "1"


def named_now(name, start=False, wait=8):
    spots = ((150, 80), (150, 118), (220, 118), (320, 240), (500, 360), (640, 420), (win["w"] - 80, 26), (win["w"] - 200, 27))
    end = time.time() + wait
    while True:
        for x, y in spots:
            go(win["x"] + x, win["y"] + y, 60, 220)
            for item in ax():
                fits = item["name"].startswith(name) if start else item["name"] == name
                if fits and item["w"] > 0:
                    return item
        if time.time() > end:
            return None
        time.sleep(0.3)


def press(x, y):
    go(win["x"] + x, win["y"] + y)
    pt("path", "down", "up")
    time.sleep(0.7)


def rest(x, y, wait=1.2):
    go(win["x"] + x, win["y"] + y, 80, 200)
    time.sleep(wait)


def picture(name):
    shot(name, keep=True)
    return words_of(name)


def drag(x1, y1, x2, y2):
    go(win["x"] + x1, win["y"] + y1, 80, 200)
    pt("path", "down")
    time.sleep(0.15)
    go(win["x"] + x2, win["y"] + y2, 400, 200)
    pt("path", "up")
    time.sleep(0.8)


def twice(x, y):
    go(win["x"] + x, win["y"] + y, 60, 150)
    pt("path", "down", "up")
    time.sleep(0.08)
    pt("path", "down", "up")
    time.sleep(0.8)


def plus():
    return win["w"] - 81, 26


def middle():
    go(win["x"] + win["w"] // 2, win["y"] + 650, 80, 200)
    time.sleep(0.6)


def open_menu_item(label):
    middle()
    press(*plus())
    picture(f"{PHASE}-menu-{label.lower()}")
    hit = ocr_at(f"{PHASE}-menu-{label.lower()}", label, left=win["w"] - 280, top=30, bottom=220)
    if not hit:
        note("   one press did not open " + label)
        press(*plus())
        picture(f"{PHASE}-menu-{label.lower()}-again")
        hit = ocr_at(f"{PHASE}-menu-{label.lower()}-again", label, left=win["w"] - 280, top=30, bottom=220)
    if hit:
        press(*hit)
        time.sleep(0.8)
        return True
    failed.append("open " + label)
    return False


def show_tab(label):
    look = picture(f"{PHASE}-look-{label.lower()}")
    hit = tab_at(f"{PHASE}-look-{label.lower()}", label)
    if hit:
        press(*hit)
        time.sleep(0.6)
        return True
    note("   tab " + label + " not on the strip | " + " ".join(look.split())[:200])
    return open_menu_item(label)


def tab_at(picture_name, label):
    return ocr_at(picture_name, label, left=250, top=8, bottom=48)


def hover_card(kind, x, y, opened):
    rest(x, y, 1.3)
    picture(f"{PHASE}-{kind}-card")
    press(x, y)
    time.sleep(0.5)
    text = picture(f"{PHASE}-{kind}-click")
    if opened and opened.lower() not in text.lower():
        note("   click picture may not show " + opened)
    rest(x, y, 3)
    picture(f"{PHASE}-{kind}-stay")
    middle()
    rest(x, y, 1.3)
    picture(f"{PHASE}-{kind}-back")
    middle()


def project_point():
    try:
        found = row("Project shop", wait=4)
        return found["x"] - win["x"] + 60, found["y"] - win["y"] + found["h"] / 2
    except LookupError:
        return 90, 118


def session_point():
    rows = []
    try:
        from ui import side_rows

        rows = side_rows()
    except Exception as error:
        note("   sidebar " + str(error)[:200])
    skip = ("attention", "automation", "project shop", "add project", "projects", "spaces", "pinned")
    for item in rows:
        name = item["name"].lower()
        if item["x"] - win["x"] < 270 and not any(name.startswith(word) or word in name for word in skip):
            return item["x"] - win["x"] + min(80, item["w"] / 2), item["y"] - win["y"] + item["h"] / 2, item["name"]
    picture(f"{PHASE}-session-look")
    hit = ocr_at(f"{PHASE}-session-look", "Stay", start=True, left=0, top=100, bottom=220)
    if hit:
        return hit[0], hit[1], "Stay in the shop."
    failed.append("session row")
    return 110, 150, ""


def start_session():
    shop = None
    try:
        shop = row("Project shop", wait=4)
    except LookupError:
        failed.append("project row")
        return
    go(shop["x"] + shop["w"] / 2, shop["y"] + shop["h"] / 2)
    time.sleep(0.4)
    click(shop, dx=max(8, shop["w"] - 12))
    time.sleep(0.8)
    picture(f"{PHASE}-start-menu")
    task = named_now("Start with a task", start=True, wait=4)
    if task:
        click(task)
        time.sleep(1)
    picture(f"{PHASE}-start")
    field = named_now("What should the agent do?", start=True, wait=4)
    send = named_now("Send", wait=4)
    if field:
        click(field)
    elif send:
        go(send["x"] - 180, send["y"] - 40, 80, 200)
        pt("path", "down", "up")
        time.sleep(0.4)
    else:
        failed.append("start field")
        press(520, 430)
    typed("Stay in the shop.")
    send = named_now("Send", wait=4) or send
    if send:
        click(send)
    else:
        failed.append("send")
        press(700, 482)
    end = time.time() + 20
    while time.time() < end:
        code, said = shell("vibest ls --full", cwd=SHOP, wait=10)
        if "ses_" in said:
            note("   session started")
            time.sleep(1)
            picture(f"{PHASE}-session-started")
            return
        time.sleep(1)
    failed.append("start session")
    picture(f"{PHASE}-session-started")


def walk():
    note(f"-- setup {PHASE} {TARGET}")
    os.makedirs(SHOP, exist_ok=True)
    shell("git init -q -b main && echo '# shop' > README.md && git add README.md && git -c user.name=Sam -c user.email=sam@fernway.example commit -q -m Start", cwd=SHOP)
    with open(f"{SHOP}/{LONG}", "w") as out:
        out.write("long name\n")
    prepare_pi()
    start_model()
    shell("vibest server start")
    shell("vibest project add", cwd=SHOP)
    start_app()
    place()
    wide, high = map(int, pt("screen").split())
    pt("place", win["id"], min(WIDE, wide), min(HIGH, high - 40))
    time.sleep(2)
    find_window()
    note("   window " + json.dumps(win))
    install_layout()
    key(ESC)
    time.sleep(0.6)
    opened = picture(f"{PHASE}-00-open")
    if "welcome" in opened.lower():
        note("   Welcome to Vibest still open after Escape")
        failed.append("welcome after escape")
        press(int(win["w"] / 2 + 206), 266)
        time.sleep(0.6)
        picture(f"{PHASE}-00-closed")

    px, py = project_point()
    hover_card("project", px, py, "shop")

    start_session()
    try:
        from ui import unfold

        unfold("shop", "Stay in the shop.")
    except Exception as error:
        note("   unfold " + str(error)[:200])
    sx, sy, sname = session_point()
    hover_card("session", sx, sy, sname.split()[0] if sname else "")

    px, py = project_point()
    press(px, py)
    time.sleep(0.8)
    picture(f"{PHASE}-folded")
    rest(px, py, 1.3)
    folded = picture(f"{PHASE}-folded-card")
    hit = ocr_at(f"{PHASE}-folded-card", "Stay", start=True, left=250, top=80, bottom=400)
    if not hit:
        hit = ocr_at(f"{PHASE}-folded-card", "shop", start=True, left=250, top=80, bottom=400)
    if hit:
        hover_card("folded", hit[0], hit[1], "Stay")
    else:
        failed.append("folded card row")
        note("   folded card | " + " ".join(folded.split())[:300])
        middle()

    px, py = project_point()
    press(px, py)
    time.sleep(0.6)

    for label in ("Files", "Changes", "Library", "Notes"):
        open_menu_item(label)
    six = picture(f"{PHASE}-01-six-1300")
    for label in ("Agents", "Issues", "Files", "Changes", "Library", "Notes"):
        if label.lower() not in six.lower():
            failed.append("tab " + label)

    split = 256 + int((win["w"] - 256) / 2.4)
    drag(split, 400, min(win["w"] - 300, split + 220), 400)
    picture(f"{PHASE}-02-narrow")

    strip_x = win["w"] - 220
    rest(strip_x, 27, 0.4)
    for _ in range(12):
        pt("scroll", "-240")
        time.sleep(0.05)
    time.sleep(0.4)
    picture(f"{PHASE}-03-wheel-end")
    for _ in range(12):
        pt("scroll", "240")
        time.sleep(0.05)
    time.sleep(0.4)
    picture(f"{PHASE}-04-wheel-start")

    six = picture(f"{PHASE}-05-tabs")
    first = tab_at(f"{PHASE}-05-tabs", "Agents") or tab_at(f"{PHASE}-05-tabs", "Issues")
    last = tab_at(f"{PHASE}-05-tabs", "Notes") or tab_at(f"{PHASE}-05-tabs", "Library")
    if first:
        press(*first)
        picture(f"{PHASE}-06-first")
    else:
        failed.append("first tab")
    six = picture(f"{PHASE}-05-tabs-again")
    last = tab_at(f"{PHASE}-05-tabs-again", "Notes") or last
    if last:
        press(*last)
        picture(f"{PHASE}-07-last")
    else:
        failed.append("last tab")

    hover_tab = tab_at(f"{PHASE}-07-last", "Notes") or tab_at(f"{PHASE}-07-last", "Library") or last
    if hover_tab:
        rest(hover_tab[0], hover_tab[1], 0.8)
        picture(f"{PHASE}-08-hover-close")
        press(hover_tab[0] + 28, hover_tab[1])
        time.sleep(0.6)
        picture(f"{PHASE}-09-closed")
        show_tab("Notes")
    else:
        failed.append("hover tab")

    shown = picture(f"{PHASE}-10-before-drag")
    notes = tab_at(f"{PHASE}-10-before-drag", "Notes")
    issues = tab_at(f"{PHASE}-10-before-drag", "Issues")
    if notes and issues:
        drag(notes[0], notes[1], issues[0], issues[1])
        picture(f"{PHASE}-11-drag")
    else:
        failed.append("drag tabs")
        note("   drag tabs | " + " ".join(shown.split())[:300])

    right = tab_at(f"{PHASE}-11-drag", "Issues") or tab_at(f"{PHASE}-11-drag", "Agents") or issues
    if right:
        go(win["x"] + right[0], win["y"] + right[1])
        pt("path", "rdown", "rup")
        time.sleep(0.8)
        picture(f"{PHASE}-12-right-click")
        key(ESC)
        time.sleep(0.4)
    else:
        failed.append("right click")

    show_tab("Files")
    files = picture(f"{PHASE}-13-files")
    readme = ocr_at(f"{PHASE}-13-files", "README.md", start=True, left=win["w"] - 280, top=80, bottom=400)
    if not readme:
        readme = ocr_at(f"{PHASE}-13-files", "README", start=True, left=win["w"] - 280, top=80, bottom=400)
    if readme:
        press(*readme)
        time.sleep(0.8)
        picture(f"{PHASE}-14-preview")
        tab = tab_at(f"{PHASE}-14-preview", "README.md") or tab_at(f"{PHASE}-14-preview", "README")
        if tab:
            twice(*tab)
            picture(f"{PHASE}-15-kept")
        else:
            twice(readme[0], readme[1])
            picture(f"{PHASE}-15-kept")
    else:
        failed.append("readme")
        note("   files | " + " ".join(files.split())[:300])

    long_hit = ocr_at(f"{PHASE}-13-files", "this-is-a-very-long", start=True, left=win["w"] - 360, top=80, bottom=500)
    if not long_hit:
        files = picture(f"{PHASE}-13-files-again")
        long_hit = ocr_at(f"{PHASE}-13-files-again", "this-is-a-very-long", start=True, left=win["w"] - 360, top=80, bottom=500)
    if long_hit:
        press(*long_hit)
        time.sleep(0.8)
        picture(f"{PHASE}-16-long-name")
    else:
        failed.append("long name")

    sh("herdr-app", "do", "app.quit")
    time.sleep(2)
    with open(f"{APP}/settings.json", "w") as out:
        out.write('{"updates":"off","appearance":"dark"}\n')
    start_app()
    find_window()
    pt("place", win["id"], min(WIDE, wide), min(HIGH, high - 40))
    time.sleep(2)
    find_window()
    install_layout()
    key(ESC)
    time.sleep(0.6)
    picture(f"{PHASE}-17-dark")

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
