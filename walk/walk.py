import json, os, subprocess, time, traceback

from ui import *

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


def names():
    return [r["name"] for r in ax()]


def dump(tag):
    rows = ax()
    path = f"{OUT}/{PHASE}-{tag}-ax.json"
    with open(path, "w") as out:
        json.dump(rows, out)
    note("   ax " + tag + " | " + " | ".join(sorted({r["name"][:50] for r in rows}))[:1800])
    return rows


def red():
    words = ("could not be re-rendered", "interrupted", "Couldn't read the project folder")
    found = [n for n in names() if any(w.lower() in n.lower() for w in words)]
    if found:
        note("   RED " + " | ".join(found))
    return found


def panel_spots():
    spots = []
    for y in range(24, min(win["h"] - 20, 820), 36):
        for x in range(max(280, win["w"] - 460), win["w"] - 20, 40):
            spots.append((x, y))
    return spots


def see(name, start=False, wait=12):
    return hunt(name, panel_spots(), start=start, wait=wait)


def click_name(name, start=False, wait=12):
    click(see(name, start=start, wait=wait))


def install_layout():
    dist = f"{ROOT}/apps/vibest-herdr-app-layout/dist"
    for part in ("layouts", "mods", "themes"):
        sh("rm", "-rf", f"{APP}/{part}")
        sh("cp", "-R", f"{dist}/{part}", f"{APP}/")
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
    total = 0
    for _, _, files in os.walk(directory):
        total += len(files)
    note(f"   files asked {count}, wrote {made}, counted {total}")
    return total


def open_library():
    try:
        click_name("Library", wait=3)
        return
    except LookupError:
        pass
    click_name("Add panel tab")
    time.sleep(0.6)
    shot(f"{PHASE}-add-menu", keep=True)
    try:
        click(at("Library", menu=True, wait=6))
    except LookupError:
        click_name("Library")


def wait_list(limit=45):
    start = time.time()
    seen = []
    while time.time() - start < limit:
        seen = names()
        if any("could not be re-rendered" in n or n.strip() == "interrupted" or "interrupted" in n.lower() for n in seen):
            return "fault", time.time() - start, seen
        if any(n == "Recent files" or n.startswith("newest-") or n in ("artifacts", "Expand artifacts", "notes.md") for n in seen):
            return "list", time.time() - start, seen
        time.sleep(0.4)
        passing([(win["w"] - 80, 80), (win["w"] - 200, 200), (win["w"] - 200, 360)], ("Recent files", "Library"))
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
    install_layout()
    shot(f"{PHASE}-00-open")
    click(row("Project shop"), dx=60)
    time.sleep(2)
    shot(f"{PHASE}-01-shop")
    dump("shop")


def before():
    setup()
    t0 = time.time()
    open_library()
    kind, seconds, seen = wait_list(60)
    record_time("library", seconds)
    shot(f"{PHASE}-02-library", keep=True)
    dump("library")
    fault = kind == "fault" or bool(red())
    with open(f"{OUT}/before-fault.txt", "w") as out:
        out.write(("fault yes\n" if fault else "fault no\n") + f"kind {kind}\nseconds {seconds:.3f}\nfiles {FILES}\n")
        out.write("names: " + " | ".join(seen[:80]) + "\n")
    note("   before result " + kind + (" FAULT" if fault else " no fault"))
    if not fault:
        failed.append("before showed no fault")


def after():
    setup()
    t0 = time.time()
    open_library()
    kind, seconds, seen = wait_list(45)
    record_time("library", seconds)
    shot(f"{PHASE}-02-library", keep=True)
    dump("library")
    if kind != "list":
        failed.append("library list " + kind)
    if red():
        failed.append("red after open")
    wanted = ["newest-1.md", "newest-2.md", "newest-3.md", "newest-4.md", "newest-5.md"]
    shown = " ".join(names())
    missing = [n for n in wanted if n not in shown]
    note("   newest missing " + (", ".join(missing) or "none"))
    if missing:
        failed.append("newest " + ",".join(missing))
    tops = [n for n in ("artifacts", "memory", "notes.md", "preferences.md") if n in shown or f"Expand {n}" in shown]
    note("   top " + (", ".join(tops) or "none"))
    if "artifacts" not in shown and "Expand artifacts" not in shown:
        failed.append("top folders")

    for n in range(1, 21):
        shell(f'vibest issue create "Event {n}"', cwd=SHOP)
    time.sleep(1.5)
    shot(f"{PHASE}-03-after-20-issues", keep=True)
    dump("after-issues")
    if "Library" not in names() and "Recent files" not in names():
        failed.append("tab left after issues")
    if red():
        failed.append("red after issues")

    try:
        folder = see("Expand artifacts", start=True, wait=8)
    except LookupError:
        folder = see("artifacts", wait=8)
    click(folder)
    time.sleep(1)
    shot(f"{PHASE}-04-folder-open", keep=True)
    dump("folder-open")
    try:
        folder = see("Collapse artifacts", start=True, wait=8)
    except LookupError:
        folder = see("artifacts", wait=8)
    click(folder)
    time.sleep(1)
    shot(f"{PHASE}-05-folder-closed", keep=True)

    try:
        folder = see("Expand artifacts", start=True, wait=8)
    except LookupError:
        folder = see("artifacts", wait=8)
    click(folder)
    time.sleep(1)
    try:
        run = see("Expand run-0007", start=True, wait=8)
    except LookupError:
        run = see("run-0007", wait=8)
    click(run)
    time.sleep(1)
    shot(f"{PHASE}-06-run-0007", keep=True)
    try:
        file = see("Open artifacts/run-0007/newest-1.md", start=True, wait=8)
    except LookupError:
        file = see("newest-1.md", wait=8)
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
        if red():
            failed.append("red after sort " + column)

    try:
        big = see("Expand big", start=True, wait=8)
    except LookupError:
        try:
            big = see("big", wait=8)
        except LookupError:
            folder = see("Expand artifacts", start=True, wait=6)
            click(folder)
            time.sleep(0.8)
            big = see("big", wait=8)
    click(big)
    time.sleep(1)
    shot(f"{PHASE}-09-big-open", keep=True)
    end = time.time() + 40
    found_end = False
    while time.time() < end:
        shown = names()
        if any("page-4999" in n for n in shown):
            found_end = True
            break
        go(win["x"] + win["w"] - 180, win["y"] + 520, 40, 80)
        pt("scroll", "-240")
        time.sleep(0.15)
    shot(f"{PHASE}-10-big-end", keep=True)
    dump("big-end")
    note("   scrolled to page-4999: " + str(found_end))
    if not found_end:
        failed.append("scroll end")
    if red():
        failed.append("red after scroll")

    try:
        long = see(LONG, start=True, wait=8)
    except LookupError:
        try:
            click(see("Collapse big", start=True, wait=4))
        except LookupError:
            pass
        time.sleep(0.6)
        long = see(LONG[:20], start=True, wait=8)
    go(*point(long), hold=1600)
    shot(f"{PHASE}-11-hover-long", keep=True)
    dump("hover")
    hover_names = names()
    note("   hover names " + " | ".join(n for n in hover_names if LONG[:12] in n or "very-long" in n))
    if not any(LONG in n for n in hover_names):
        failed.append("hover long name")

    click_name("Overview")
    time.sleep(1)
    shot(f"{PHASE}-12-overview", keep=True)
    click_name("Library")
    time.sleep(1.5)
    shot(f"{PHASE}-13-library-again", keep=True)
    dump("library-again")
    if red():
        failed.append("red after overview")
    if "Recent files" not in names() and "newest-1.md" not in " ".join(names()):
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
    if red():
        failed.append("red after project switch")
    if "Recent files" not in names() and "newest-1.md" not in " ".join(names()):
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
if PHASE == "after" and failed:
    raise SystemExit(1)
if PHASE == "before" and failed and "before showed no fault" not in failed:
    raise SystemExit(1)
