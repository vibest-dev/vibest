# The new parts of walk.py against a list that is played here: python3 -I check.py (from a folder with data.py beside walk.py).
import json, sys, types
sys.path.insert(0, sys.argv[2]); world_file = sys.argv[3]
app = sys.argv[1]
sys.argv = ["walk.py", app, world_file]
import walk
KEY = "session:e:{}".format
class Played(walk.Window):
    def __init__(self, listed, pinned=()):
        self.place, self.off, self.before = [0, 0, 1200, 760], 0, {}
        self.list, self.pins = listed, pinned
    def rest(self): pass
    def act(self, what, *how):
        if what == "wheel": self.off = min(max(0, self.off - how[0]), max(0, len(self.list) * 32 - 500))
    def tree(self):
        found = [{"key": "sidebar-lists", "rect": [0, 200, 250, 500]}]
        def add(key, title, y):
            found.append({"key": key, "rect": [8, y, 234, 30]})
            found.append({"text": title, "role": "text", "rect": [20, y + 5, 100, 16]})
        for n, (key, title) in enumerate(self.pins): add(key, title, 160 - 32 * n)
        for n, (key, title) in enumerate(self.list):
            y = 200 + n * 32 - self.off
            if 170 < y < 700: add(key, title, y)
        return {"elements": found}
world = json.load(open(world_file))
row = lambda n: ("session-row-" + KEY(n), f"Talk {n}")
shop, docs = ("project-github.com/me/shop", "shop"), ("project-github.com/me/docs", "docs")
good = [shop, *map(row, range(1, 36)), docs, *map(row, range(36, 41))]
def run(window, event):
    try: window.kept_rows(event); return "ok"
    except ValueError as why: return str(why)
w = Played(good); assert run(w, {"order": "age", "all": True}) == "ok"
assert run(w, {"order": "same", "all": True}) == "ok"; w.rows(False)
assert "2 times" in run(Played(good + [row(3)]), {"order": "age"})
assert "2 times" in run(Played(good, [row(3)]), {"order": "age"})
assert "no conversation" in run(Played(good + [row(77)]), {"order": "age"})
assert "in the order" in run(Played([shop, row(2), row(1)]), {"order": "age"})
assert "no row in" in run(Played([shop, row(1), row(2), docs]), {"order": "age", "all": True})
assert "is stopped and has a row" in run(Played(good + [row(41)]), {"order": "age"})
b = Played([shop, row(2), row(1), row(3)]); assert run(b, {"earlier": True}) == "ok"
b.list = [shop, row(2), row(1), row(4), row(3)]; assert run(b, {"order": "before"}) == "ok"
b.list = [shop, row(1), row(2), row(3)]; assert "in the order" in run(b, {"order": "before"})
w.show("session-row-" + KEY(38)); assert w.off > 0
print("the check of the walk is right")
