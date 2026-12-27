import sys

import gi

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi


# The middle on the screen of every row with this name in the folder window of GTK.
def walk(e, depth):
    if e is None or depth > 40:
        return
    if e.get_name() == sys.argv[1] and e.get_component_iface():
        r = e.get_component_iface().get_extents(Atspi.CoordType.SCREEN)
        if r.width > 0 and r.height > 0 and r.x > 330 and r.y > 60:
            print(r.x + min(r.width // 2, 60), r.y + r.height // 2)
    for i in range(min(e.get_child_count(), 300)):
        walk(e.get_child_at_index(i), depth + 1)


desktop = Atspi.get_desktop(0)
for i in range(desktop.get_child_count()):
    app = desktop.get_child_at_index(i)
    if app and "portal" in (app.get_name() or "").lower():
        walk(app, 0)
