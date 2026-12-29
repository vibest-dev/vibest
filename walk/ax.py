import json
import sys

import gi

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi

left, top = int(sys.argv[2]), int(sys.argv[3])
seen = 0
ON = (Atspi.StateType.SELECTED, Atspi.StateType.CHECKED, Atspi.StateType.PRESSED)


def walk(e, depth):
    global seen
    seen += 1
    if e is None or seen > 4000 or depth > 90:
        return
    try:
        name = e.get_name()
        box = e.get_component_iface()
        if name and box:
            r = box.get_extents(Atspi.CoordType.WINDOW)
            states = e.get_state_set()
            print(
                json.dumps(
                    {
                        "role": e.get_role_name(),
                        "name": name[:200],
                        "on": any(states.contains(s) for s in ON),
                        "x": r.x + left,
                        "y": r.y + top,
                        "w": r.width,
                        "h": r.height,
                    }
                )
            )
        for i in range(e.get_child_count()):
            walk(e.get_child_at_index(i), depth + 1)
    except Exception as error:
        print("lost", error, file=sys.stderr)


desktop = Atspi.get_desktop(0)
apps = [desktop.get_child_at_index(i) for i in range(desktop.get_child_count())]
for app in apps:
    if app and "herdr" in (app.get_name() or "").lower():
        walk(app, 0)
print("apps", [a.get_name() for a in apps if a], "nodes", seen, file=sys.stderr)
