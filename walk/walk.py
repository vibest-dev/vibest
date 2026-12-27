import json, os, re, subprocess, time, traceback

from ui import HOME, OUT, at, ax, click, find_window, go, hunt, passing, place, point, pt, row, sh, shot, start_app, win

PHASE = os.environ["PHASE"]
TARGET = os.environ["TARGET"]
FILES = int(os.environ.get("FILES", "30005"))
ROOT = os.environ.get("GITHUB_WORKSPACE", os.getcwd())
APP = f"{HOME}/.config/herdr-app"
SHOP = f"{HOME}/shop"
GARDEN = f"{HOME}/garden"
LONG = "this-is-a-very-long-file-name-that-should-be-cut-in-the-library-list.md"
failed = []
times = {}


def note(line):
    print(line, flush=True)
    with open(f"{OUT}/{PHASE}.log", "a") as log:
        log.write(line + "\n")


def shell(line, cwd=None, wait=300):
    note("   $ " + line)
    done = subprocess.run(["bash", "-c", line], cwd=cwd or HOME, capture_output=True, text=True, timeout=wait, stdin=subprocess.DEVNULL)
    said = (done.stdout + done.stderr).strip()
    if said:
        note("   " + said[:4000].replace("\n", "\n   "))
    if done.returncode:
        note(f"   [exit {done.returncode}]")
    return done.returncode, said


def wake():
    spots = [
        (win["w"] - 36, 27),
        (win["w"] - 70, 27),
        (win["w"] - 180, 27),
        (win["w"] - 70, 40),
        (win["w"] - 180, 80),
        (win["w"] - 220, 160),
        (win["w"] - 220, 280),
        (win["w"] - 220, 360),
        (win["w"] - 220, 440),
        (win["w"] - 120, 520),
    ]
    passing(spots, ("Library", "Add panel tab", "Refresh library", "Sort by Name", "interrupted", "Copy details", "Agents"))
    return ax()


def names():
    return [r["name"] for r in wake()]


def dump(tag):
    rows = wake()
    path = f"{OUT}/{PHASE}-{tag}-ax.json"
    with open(path, "w") as out:
        json.dump(rows, out)
    note("   ax " + tag + " | " + " | ".join(sorted({r["name"][:50] for r in rows}))[:1800])
    return rows


def words_of(picture):
    path = f"{OUT}/{picture}.png"
    if not os.path.exists(path):
        return ""
    said = sh("tesseract", path, "stdout")
    note("   ocr " + picture + " | " + " ".join(said.split())[:400])
    return said


def fault_in(text):
    low = text.lower().replace("ubrary", "library")
    return (
        "could not be re" in low
        or "showing the last version" in low
        or "last version that worked" in low
        or "copy details" in low
        or "copy det" in low
        or "couldn't read the project folder" in low
        or "interrupted" in low
        or "imtarupt" in low
        or "re-ender" in low
        or ("loading" in low and "recent files" not in low and ("library" in low or "hide panel" in low))
    )


def panel_text(picture):
    path = f"{OUT}/{picture}.png"
    if not os.path.exists(path) or not win:
        return ""
    left = 740 if win["w"] > 1100 else max(280, win["w"] // 2)
    crop = f"{OUT}/{picture}-panel.png"
    sh("convert", path, "-crop", f"{max(80, win['w'] - left)}x{win['h']}+{left}+0", "+repage", crop)
    said = sh("tesseract", crop, "stdout")
    note("   ocr-panel " + picture + " | " + " ".join(said.split())[:400])
    return said


def red_bar(picture):
    path = f"{OUT}/{picture}.png"
    if not os.path.exists(path):
        return False
    said = sh(
        "convert",
        path,
        "-crop",
        "700x24+800+38",
        "+repage",
        "-fx",
        "(r>0.55)&&(g<0.50)&&(b<0.50)?1:0",
        "-format",
        "%[fx:mean]",
        "info:",
    )
    try:
        mean = float(said.split()[0])
    except (ValueError, IndexError):
        note("   red-bar parse " + said[:120])
        return False
    hit = mean > 0.01
    note(f"   red-bar {picture} mean={mean:.4f} hit={hit}")
    return hit


def picture_fault(picture):
    text = words_of(picture) + " " + panel_text(picture)
    return fault_in(text) or red_bar(picture)


def saw_end(text):
    compact = text.lower().replace(" ", "").replace("o", "0")
    return "page-4999" in compact or "page4999" in compact or "4999.md" in compact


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
        if not text:
            continue
        rows.append({"text": text, "x": int(parts[6]), "y": int(parts[7]), "w": int(parts[8]), "h": int(parts[9])})
    return rows


def ocr_at(picture, needle):
    words = ocr_words(picture)
    want = needle.lower()
    for i, word in enumerate(words):
        blob = word["text"].lower()
        left, top, right, bottom = word["x"], word["y"], word["x"] + word["w"], word["y"] + word["h"]
        for nxt in words[i + 1 : i + 8]:
            if abs(nxt["y"] - word["y"]) > 14:
                break
            blob += nxt["text"].lower()
            right = max(right, nxt["x"] + nxt["w"])
            bottom = max(bottom, nxt["y"] + nxt["h"])
            if want in blob.replace(" ", ""):
                break
        if want in blob.replace(" ", "") or want in word["text"].lower():
            return {
                "name": needle,
                "x": win["x"] + left,
                "y": win["y"] + top,
                "w": max(24, right - left),
                "h": max(18, bottom - top),
                "role": "button",
                "on": False,
            }
    return None


def red(picture=None):
    found = [n for n in names() if fault_in(n)]
    if picture and picture_fault(picture):
        found.append("picture")
    if found:
        note("   RED " + " | ".join(found))
    return found


def panel_spots():
    spots = []
    left = 760 if win["w"] > 1100 else max(280, win["w"] // 2)
    for y in (27, 40, 90, 180, 280, 360, 440, 540, 660):
        for x in range(left, win["w"] - 16, 90):
            spots.append((x, y))
    return spots


def see(name, start=False, wait=12):
    rows = [r for r in wake() if (r["name"].startswith(name) if start else r["name"] == name) and r["x"] - win["x"] > 255]
    if rows:
        return rows[0]
    return hunt(name, panel_spots(), start=start, wait=wait)


def named(name, start=False):
    rows = [r for r in wake() if (r["name"].startswith(name) if start else r["name"] == name)]
    if not rows:
        raise LookupError("nothing is called " + name)
    return rows[0]


def table_rows():
    try:
        head = named("Sort by Name", start=True)
    except LookupError:
        return []
    rows = []
    for r in wake():
        if r["y"] < head["y"] + head["h"] - 2:
            continue
        if r["x"] + r["w"] < head["x"] or r["x"] > head["x"] + 520:
            continue
        if r["h"] < 18 or r["h"] > 56:
            continue
        if r["name"] in ("Sort by Name", "Sort by Size", "Sort by Modified", "button"):
            if r["name"] == "button" or r["role"] in ("button", "push button", "list item", "table row"):
                rows.append(r)
            continue
        if r["x"] - win["x"] > 255:
            rows.append(r)
    rows.sort(key=lambda r: (r["y"], r["x"]))
    uniq = []
    for r in rows:
        if not uniq or abs(r["y"] - uniq[-1]["y"]) > 12:
            uniq.append(r)
    note("   table " + " | ".join(f"{r['name']} @{r['y'] - win['y']:.0f}" for r in uniq[:12]))
    return uniq


def show_list():
    try:
        named("Sort by Name", start=True)
        return
    except LookupError:
        pass
    try:
        click_name("Library", wait=4)
    except LookupError:
        open_library()
    time.sleep(1)


def folder_row(path):
    needle = path.split("/")[-1]
    show_list()
    shot(f"{PHASE}-row", keep=True)
    found = ocr_at(f"{PHASE}-row", needle)
    if found and found["x"] - win["x"] > 255:
        try:
            head = named("Sort by Name", start=True)
            if found["y"] >= head["y"] + head["h"] - 2:
                return found
        except LookupError:
            pass
    for label in (f"Expand {path}", f"Collapse {path}", f"Open {path}", path):
        try:
            return see(label, start=True, wait=3)
        except LookupError:
            pass
    rows = table_rows()
    for r in rows:
        if path in r["name"] or needle in r["name"]:
            return r
    if path == "artifacts" and rows:
        return rows[0]
    try:
        head = named("Sort by Name", start=True)
    except LookupError as error:
        raise LookupError("no folder row " + path) from error
    guess = {"artifacts": 0, "big": 1, "run-0000": 2, "run-0007": 9}.get(needle, 1)
    index = guess
    for i, r in enumerate(rows):
        if needle in r["name"]:
            index = i
            break
    return {"name": path, "x": head["x"] + 40, "y": head["y"] + head["h"] + 10 + index * 40, "w": 220, "h": 32, "role": "button", "on": False}


def click_name(name, start=False, wait=12):
    click(see(name, start=start, wait=wait))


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


def make_repo(folder, title):
    os.makedirs(folder, exist_ok=True)
    shell(f"git init -q -b main && echo '# {title}' > README.md && git add README.md && git -c user.name=Sam -c user.email=sam@fernway.example commit -q -m Start", cwd=folder)


def project_dir(folder):
    code, said = shell("vibest api project.current", cwd=folder)
    data = json.loads(said)
    if "directory" in data:
        return data["directory"]
    if isinstance(data.get("data"), dict) and "directory" in data["data"]:
        return data["data"]["directory"]
    raise RuntimeError("no project directory in " + said[:400])


def fill(directory, count):
    day = time.time() - 86_400
    made = 0

    def make(path, stamp):
        nonlocal made
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, "w") as out:
            out.write(path)
        os.utime(path, (stamp, stamp))
        made += 1

    runs = 250
    extra = max(0, count - 30005)
    if extra:
        runs += (extra + 99) // 100
    for run in range(runs):
        for n in range(100):
            make(f"{directory}/artifacts/run-{run:04d}/log-{n:04d}.txt", day - run)
    for n in range(5000):
        make(f"{directory}/artifacts/big/page-{n:04d}.md", day - n)
    for n in range(1, 6):
        make(f"{directory}/artifacts/run-0007/newest-{n}.md", day + 3600 * (6 - n))
    make(f"{directory}/artifacts/{LONG}", day + 10)
    for extra in ("notes.md", "preferences.md"):
        path = f"{directory}/{extra}"
        if not os.path.exists(path):
            make(path, day)
    os.makedirs(f"{directory}/memory", exist_ok=True)
    memory = f"{directory}/memory/MEMORY.md"
    if not os.path.exists(memory):
        make(memory, day)
    total = 0
    for _, _, files in os.walk(directory):
        total += len(files)
    note(f"   files asked {count}, wrote {made}, counted {total}")
    return total


def tab_click(name):
    shot(f"{PHASE}-look", keep=True)
    found = ocr_at(f"{PHASE}-look", name)
    if found and found["y"] - win["y"] < 56:
        return found
    try:
        return see(name, wait=4)
    except LookupError:
        return None


def open_library():
    tab = tab_click("Library")
    if tab:
        click(tab)
        return
    add = tab_click("Add panel tab")
    if not add:
        issues = tab_click("Issues") or tab_click("Agents")
        y = (issues["y"] + issues["h"] / 2) if issues else win["y"] + 27
        add = {"name": "Add panel tab", "x": win["x"] + win["w"] - 62, "y": y - 12, "w": 24, "h": 24, "role": "button", "on": False}
        note("   add tab from picture @" + str(int(add["x"])) + "," + str(int(add["y"])))
    click(add)
    time.sleep(0.6)
    shot(f"{PHASE}-add-menu", keep=True)
    item = ocr_at(f"{PHASE}-add-menu", "Library")
    if item:
        click(item)
        return
    try:
        click(at("Library", menu=True, wait=6))
    except LookupError:
        click_name("Library")


def wait_list(limit=45):
    start = time.time()
    seen = []
    while time.time() - start < limit:
        seen = names()
        blob = " ".join(seen)
        if fault_in(blob):
            return "fault", time.time() - start, seen
        shot(f"{PHASE}-wait-list", keep=True)
        if picture_fault(f"{PHASE}-wait-list"):
            return "fault", time.time() - start, seen
        text = (words_of(f"{PHASE}-wait-list") + " " + panel_text(f"{PHASE}-wait-list")).lower()
        listed = any(
            n == "Recent files"
            or n == "Refresh library"
            or n.startswith("Sort by ")
            or n.startswith("Open recent ")
            or n.startswith("newest-")
            or n in ("artifacts", "Expand artifacts", "notes.md")
            for n in seen
        )
        if listed and ("recent files" in text or "newest-1" in text or "sort by" in text or any(n.startswith("Open recent ") or n.startswith("Sort by ") for n in seen)):
            return "list", time.time() - start, seen
        time.sleep(0.4)
    shot(f"{PHASE}-wait-list", keep=True)
    if picture_fault(f"{PHASE}-wait-list"):
        return "fault", time.time() - start, seen
    text = (words_of(f"{PHASE}-wait-list") + " " + panel_text(f"{PHASE}-wait-list")).lower()
    if "recent files" in text or "newest-1" in text or "sort by" in text:
        return "list", time.time() - start, seen
    return "timeout", time.time() - start, seen


def record_time(kind, seconds):
    times[kind] = round(seconds, 3)
    with open(f"{OUT}/times.txt", "a") as out:
        out.write(f"{PHASE} {TARGET} files={FILES} {kind} {seconds:.3f}s\n")
    note(f"   time {kind} {seconds:.3f}s")


def setup():
    note(f"-- setup {PHASE} {TARGET} files={FILES}")
    make_repo(SHOP, "shop")
    make_repo(GARDEN, "garden")
    shell("vibest server start")
    shell("vibest project add", cwd=SHOP)
    shell("vibest project add", cwd=GARDEN)
    shop_dir = project_dir(SHOP)
    garden_dir = project_dir(GARDEN)
    note("   shop " + shop_dir)
    fill(shop_dir, FILES)
    os.makedirs(f"{garden_dir}/artifacts", exist_ok=True)
    with open(f"{garden_dir}/artifacts/garden-note.md", "w") as out:
        out.write("garden\n")
    start_app()
    place()
    wide, high = map(int, pt("screen").split())
    pt("place", win["id"], min(1560, wide), min(860, high - 40))
    time.sleep(2)
    find_window()
    note("   window " + str(win))
    install_layout()
    shot(f"{PHASE}-00-open")
    click(row("Project shop"), dx=60)
    time.sleep(2)
    shot(f"{PHASE}-01-shop")
    dump("shop")
    click(row("Project shop"), dx=60)
    time.sleep(1)


def before():
    setup()
    open_library()
    kind, seconds, seen = wait_list(20)
    record_time("library", seconds)
    shot(f"{PHASE}-02-library", keep=True)
    dump("library")
    fault = kind == "fault" or bool(red(f"{PHASE}-02-library"))
    with open(f"{OUT}/before-fault.txt", "w") as out:
        out.write(("fault yes\n" if fault else "fault no\n") + f"kind {kind}\nseconds {seconds:.3f}\nfiles {FILES}\n")
        out.write("names: " + " | ".join(seen[:80]) + "\n")
    note("   before result " + kind + (" FAULT" if fault else " no fault"))
    if not fault:
        failed.append("before showed no fault")


def after():
    setup()
    open_library()
    kind, seconds, seen = wait_list(20)
    record_time("library", seconds)
    shot(f"{PHASE}-02-library", keep=True)
    dump("library")
    if kind != "list":
        failed.append("library list " + kind)
    if red(f"{PHASE}-02-library"):
        failed.append("red after open")
    try:
        click_name("Enter full screen", wait=4)
        time.sleep(1)
        shot(f"{PHASE}-02-library-wide", keep=True)
        click_name("Exit full screen", wait=4)
        time.sleep(1)
    except LookupError:
        note("   full screen skipped")
    wanted = ["newest-1.md", "newest-2.md", "newest-3.md", "newest-4.md", "newest-5.md"]
    shown = names()
    blob = " ".join(shown) + " " + words_of(f"{PHASE}-02-library") + " " + words_of(f"{PHASE}-02-library-wide")
    compact = blob.lower().replace(".", "").replace(" ", "")
    missing = [n for n in wanted if n not in blob and n.replace(".md", "") not in blob.lower() and n.replace(".", "").replace("-", "") not in compact]
    note("   newest missing " + (", ".join(missing) or "none"))
    if missing:
        failed.append("newest " + ",".join(missing))
    tops = [n for n in ("artifacts", "memory", "notes.md", "preferences.md") if n in shown or f"Expand {n}" in shown or n in blob]
    note("   top " + (", ".join(tops) or "none"))
    if "artifacts" not in tops:
        failed.append("top folders")

    for n in range(1, 21):
        shell(f'vibest issue create "Event {n}"', cwd=SHOP)
    time.sleep(1.5)
    shot(f"{PHASE}-03-after-20-issues", keep=True)
    dump("after-issues")
    shown_now = names()
    if "Library" not in shown_now and "Refresh library" not in shown_now and "Recent files" not in shown_now:
        failed.append("tab left after issues")
    if red(f"{PHASE}-03-after-20-issues"):
        failed.append("red after issues")

    folder = folder_row("artifacts")
    click(folder)
    time.sleep(1)
    shot(f"{PHASE}-04-folder-open", keep=True)
    dump("folder-open")
    folder = folder_row("artifacts")
    click(folder)
    time.sleep(1)
    shot(f"{PHASE}-05-folder-closed", keep=True)

    folder = folder_row("artifacts")
    click(folder)
    time.sleep(1)
    run = folder_row("run-0007")
    click(run)
    time.sleep(1)
    shot(f"{PHASE}-06-run-0007", keep=True)
    try:
        file = see("Open artifacts/run-0007/newest-1.md", start=True, wait=6)
    except LookupError:
        try:
            file = see("Open recent artifacts/run-0007/newest-1.md", start=True, wait=4)
        except LookupError:
            file = folder_row("newest-1.md")
    click(file)
    time.sleep(1.5)
    shot(f"{PHASE}-07-file-open", keep=True)
    dump("file-open")
    if red():
        failed.append("red after file")
    try:
        click_name("Library", wait=6)
    except LookupError:
        open_library()
    time.sleep(1)

    for column in ("Name", "Size", "Modified"):
        try:
            head = see(column, start=True, wait=8)
        except LookupError:
            head = see("Sort by " + column, start=True, wait=8)
        click(head)
        time.sleep(1)
        shot(f"{PHASE}-08-sort-{column.lower()}", keep=True)
        dump("sort-" + column.lower())
        if red(f"{PHASE}-08-sort-{column.lower()}"):
            failed.append("red after sort " + column)

    try:
        click_name("Sort by Name", start=True, wait=6)
        time.sleep(0.8)
    except LookupError:
        note("   name sort skipped")
    shot(f"{PHASE}-09-before-big", keep=True)
    if not ocr_at(f"{PHASE}-09-before-big", "big"):
        folder = folder_row("artifacts")
        click(folder)
        time.sleep(1)
        shot(f"{PHASE}-09-before-big", keep=True)
    big = ocr_at(f"{PHASE}-09-before-big", "big") or folder_row("big")
    click(big)
    time.sleep(1)
    shot(f"{PHASE}-09-big-open", keep=True)
    found_end = False
    last_page = -1
    stall = 0
    for step in range(420):
        if step % 8 == 0:
            shot(f"{PHASE}-10-scroll", keep=True)
            text = words_of(f"{PHASE}-10-scroll") + " " + panel_text(f"{PHASE}-10-scroll")
            if saw_end(text):
                found_end = True
                break
            nums = [int(n) for n in re.findall(r"page-(\d{4})", text.lower().replace("o", "0"))]
            high = max(nums) if nums else last_page
            if high <= last_page:
                stall += 1
            else:
                stall = 0
                last_page = high
            note("   scroll page " + str(last_page))
            if stall >= 8 and last_page >= 4900:
                found_end = saw_end(text)
                break
        go(win["x"] + win["w"] - 180, win["y"] + 520, 40, 80)
        pt("scroll", "-800")
        time.sleep(0.05)
    shot(f"{PHASE}-10-big-end", keep=True)
    dump("big-end")
    end_text = words_of(f"{PHASE}-10-big-end") + " " + panel_text(f"{PHASE}-10-big-end")
    found_end = found_end or saw_end(end_text)
    note("   scrolled to page-4999: " + str(found_end))
    if not found_end:
        failed.append("scroll end")
    if red(f"{PHASE}-10-big-end"):
        failed.append("red after scroll")

    try:
        click_name("Library", wait=4)
    except LookupError:
        open_library()
    time.sleep(1)
    for _ in range(220):
        go(win["x"] + win["w"] - 180, win["y"] + 520, 40, 40)
        pt("scroll", "800")
        time.sleep(0.03)
    shot(f"{PHASE}-11-before-hover", keep=True)
    text = words_of(f"{PHASE}-11-before-hover") + " " + panel_text(f"{PHASE}-11-before-hover")
    if "page-" in text.lower():
        big = ocr_at(f"{PHASE}-11-before-hover", "big")
        if big:
            click(big)
            time.sleep(0.8)
            shot(f"{PHASE}-11-before-hover", keep=True)
    if not ocr_at(f"{PHASE}-11-before-hover", "run-0000") and not ocr_at(f"{PHASE}-11-before-hover", "big"):
        folder = folder_row("artifacts")
        click(folder)
        time.sleep(0.8)
        shot(f"{PHASE}-11-before-hover", keep=True)
    long = None
    for step in range(160):
        shot(f"{PHASE}-11-before-hover", keep=True)
        long = ocr_at(f"{PHASE}-11-before-hover", "this-is-a-very-long")
        if long:
            break
        go(win["x"] + win["w"] - 180, win["y"] + 520, 40, 40)
        pt("scroll", "-800")
        time.sleep(0.05)
    if not long:
        failed.append("hover long name")
    else:
        go(*point(long), hold=1800)
        shot(f"{PHASE}-11-hover-long", keep=True)
        dump("hover")
        hover_text = words_of(f"{PHASE}-11-hover-long") + " " + panel_text(f"{PHASE}-11-hover-long")
        hover_names = names()
        note("   hover names " + " | ".join(n for n in hover_names if LONG[:12] in n or "very-long" in n))
        compact = hover_text.lower().replace(" ", "")
        if LONG not in hover_text and "this-is-a-very-long-file-name-that-should-be-cut-in-the-library-list" not in compact and "should-be-cut-in-the-library-list.md" not in compact:
            failed.append("hover long name")

    click_name("Overview")
    time.sleep(1)
    shot(f"{PHASE}-12-overview", keep=True)
    click_name("Library")
    time.sleep(1.5)
    shot(f"{PHASE}-13-library-again", keep=True)
    dump("library-again")
    if red(f"{PHASE}-13-library-again"):
        failed.append("red after overview")
    again = " ".join(names())
    if "Refresh library" not in again and "Recent files" not in again and "newest-1.md" not in again:
        failed.append("library after overview")

    click(row("Project garden"), dx=60)
    time.sleep(2)
    shot(f"{PHASE}-14-garden", keep=True)
    dump("garden")
    try:
        click_name("Library", wait=4)
    except LookupError:
        open_library()
    time.sleep(1.5)
    shot(f"{PHASE}-15-garden-library", keep=True)
    click(row("Project shop"), dx=60)
    time.sleep(2)
    try:
        click_name("Library", wait=4)
    except LookupError:
        open_library()
    time.sleep(1.5)
    shot(f"{PHASE}-16-shop-again", keep=True)
    dump("shop-again")
    if red(f"{PHASE}-16-shop-again"):
        failed.append("red after project switch")
    back = " ".join(names())
    if "Refresh library" not in back and "Recent files" not in back and "newest-1.md" not in back:
        failed.append("library after project switch")


try:
    (before if PHASE == "before" else after)()
except Exception as error:
    note("FAILED " + type(error).__name__ + " " + str(error)[:1800])
    note(traceback.format_exc())
    try:
        shot(f"{PHASE}-error", keep=True)
        dump("error")
    except Exception:
        pass
    failed.append(str(error)[:200])

note("failed: " + ("; ".join(failed) if failed else "none"))
with open(f"{OUT}/{PHASE}-failed.txt", "w") as out:
    out.write("\n".join(failed) + "\n")
if failed:
    raise SystemExit(1)
