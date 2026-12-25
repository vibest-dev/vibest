# preset.py <project> <split|hidden>: what Vibest shows when it opens next, and in both apps what stands in the panels:
# a file of 5,000 lines in shop, a diff of 5,000 lines in docs, the overview in market.
import json, os, sys
project, mode = sys.argv[1:]
work = "/tmp/dg/op/work"
ids = dict(line.split("=", 1) for line in open("/tmp/speed/ids").read().splitlines())
def directory(name):
    return ids["REPOS"] + "/" + name
def key(name):
    return "environment:%s:%s" % (ids["ENVIRONMENT"], directory(name))
def layout_key(name):
    return "%s:%s" % (ids["ENVIRONMENT"], ids[name.upper()])
panels = {}
file = {"path": directory("shop") + "/src/big.ts", "on": None}
for name, active in (("shop", file), ("docs", "changes"), ("market", "overview"), ("small", "changes")):
    panels[key(name)] = {
        "badges": {"agents": 0, "issues": 0}, "open": ["overview", "files", "changes"], "files": [file] if name == "shop" else [], "preview": None,
        "active": active, "issuesView": "board", "flipped": [], "filesTreeOpen": False, "mdSource": False,
    }
def change(path, new):
    try:
        old = json.load(open(path))
    except FileNotFoundError:
        old = {}
    os.makedirs(os.path.dirname(path), exist_ok=True)
    old.update(new)
    json.dump(old, open(path, "w"))
change(work + "/vibest/desktop/state.json", {
    "page": {"project": key(project)}, "panelMode": mode, "panels": panels,
    "window": {"x": 20, "y": 40, "width": 1400, "height": 840, "fullScreen": False, "display": None},
})
change(work + "/herdr-app/shared.json", {"vibest.environment.panels": json.dumps({layout_key(name): panels[key(name)] for name in ("shop", "docs", "market", "small")})})
