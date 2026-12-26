import json, os, subprocess, sys, time
# trial.py: projects, terminals and the right side of the desktop client, split at the same time, moved by the mouse.
# HAND="<x> <y>" is where the window stands: then MOUSE (hand.swift) moves the system's own mouse; else rune sends the events.
S, SHOTS, HAND = os.environ.get("SOCK", "/tmp/desktop.sock"), os.environ.get("SHOTS", "/tmp"), os.environ.get("HAND")
OX, OY = map(int, HAND.split()) if HAND else (0, 0)
MOUSE = os.environ.get("MOUSE", "/tmp/speed/hand")
failed = 0
def rune(command, *rest):
    ran = subprocess.run(["rune", "inspect", command, "--socket", S, "--compact", *rest], capture_output=True, text=True)
    if ran.returncode: print("rune", command, *rest, ran.stderr, flush=True)
    return ran.stdout
def events(*all):
    rune("input", json.dumps(all)); time.sleep(0.8)
def page():
    found = {}
    def walk(node):
        if node.get("key"): found.setdefault(node["key"], node)
        for child in node.get("children") or []: walk(child)
    walk(json.loads(rune("tree"))["tree"]["accessibility"])
    return found
def of(prefix, all=None):
    all = all or page()
    keys = [k for k in all if k.startswith((prefix + "terminal:", prefix + "session:"))]
    return {k[len(prefix):]: [round(n) for n in all[k]["bounds"]] for k in keys}
def row(): t = of("tab-"); return sorted(t, key=lambda k: t[k][0])
def descendants(node):
    for child in node.get('children') or []:
        yield child
        yield from descendants(child)
def panes(all=None):
    # The panel owns the tab row; its current terminal only occupies the body.
    return {child["key"][5:]: [round(n) for n in panel["bounds"]]
            for key, panel in (all or page()).items() if key.startswith("terminal-panel-")
            for child in descendants(panel) if (child.get("key") or "").startswith(("pane-terminal:", "pane-session:"))}
def keyboard():
    def walk(node, pane):
        key = node.get("key") or ""
        if key.startswith(("pane-terminal:", "pane-session:")): pane = key[5:]
        if node.get("role") == "terminal" and "focused" in (node.get("states") or []): return pane
        for child in node.get("children") or []:
            found = walk(child, pane)
            if found: return found
    return walk(json.loads(rune("tree"))["tree"]["accessibility"], None)
def at(rect, x=0.5, y=0.5): return (rect[0] + rect[2] * x, rect[1] + rect[3] * y)
SIDES = {"left": (0.06, 0.5), "right": (0.94, 0.5), "top": (0.5, 0.1), "bottom": (0.5, 0.94), "middle": (0.5, 0.5)}
def tab(key): return at(of("tab-")[key], 0.4)
def side(key, name): return at(panes()[key], *SIDES[name])
def shade():
    # What stands on the shaded part, with its place.
    return [(n.get("name"), [round(b) for b in n["bounds"]]) for k, n in page().items() if k.startswith("drop")]
def drag(start, end, drop=True, picture=None):
    if HAND:
        subprocess.run([MOUSE, "drag", *(str(v) for v in (start[0] + OX, start[1] + OY, end[0] + OX, end[1] + OY))])
    else:
        mid = ((start[0] + end[0]) / 2, (start[1] + end[1]) / 2)
        events({"type": "down", "x": start[0], "y": start[1]}, {"t": 0.05, "type": "move", "x": start[0] + 8, "y": start[1] + 4},
            {"t": 0.2, "type": "move", "x": mid[0], "y": mid[1]}, {"t": 0.3, "type": "move", "x": end[0], "y": end[1]}, {"t": 0.35, "type": "move", "x": end[0] + 1, "y": end[1]})
    time.sleep(0.4)
    seen = shade()
    if picture: shot(picture)
    if drop: release(end)
    return seen
def release(end):
    if HAND: subprocess.run([MOUSE, "up", str(end[0] + OX), str(end[1] + OY)]); time.sleep(0.8)
    else: events({"type": "up", "x": end[0] + 1, "y": end[1]})
def shot(name):
    if HAND: subprocess.run(["screencapture", "-x", "-o", "-l" + os.environ["WINDOW"], "%s/%s.png" % (SHOTS, name)])
    else:
        # rune writes no picture over another.
        if os.path.exists("%s/%s.png" % (SHOTS, name)): os.remove("%s/%s.png" % (SHOTS, name))
        rune("snap", "%s/%s.png" % (SHOTS, name))
def say(name, ok, note=""):
    global failed
    failed += not ok
    p = panes()
    print("PASS" if ok else "FAIL", name, note, "| row:", " ".join(names.get(k, k) for k in row()), "| panes:", " ".join("%s%s" % (names.get(k, k), p[k]) for k in p), "| keyboard:", names.get(keyboard()), flush=True)
def over(a, b, p): return p[a][1] + p[a][3] <= p[b][1] and p[a][0] == p[b][0]
def before(a, b, p): return p[a][0] + p[a][2] <= p[b][0]
def show(key): events({"type": "tap", "key": "tab-" + key})


ONE, TWO = os.environ.get("TWO", "shop docs").split()
def bounds(key, all=None): n = (all or page()).get(key); return n and [round(b) for b in n["bounds"]]
def starting(prefix, all=None): return {k[len(prefix):]: bounds(k, all) for k in (all or page()) if k.startswith(prefix)}
def projects(all=None): return {k.split("/")[-1]: v for k, v in starting("project-pane-", all).items()}
def places(all=None): return starting("panel-place-", all)
def shown(all=None): return {i: [k[4:] for k in (all or page()) if k.startswith("tab-") and "selected" in (page()[k].get("states") or []) and inside(bounds(k), r)] for i, r in places(all).items()}
def inside(a, b): return b[0] <= a[0] < b[0] + b[2] and b[1] <= a[1] < b[1] + b[3]
def right(): return [k.split("/")[-1] for k in starting("panel-of-")]
def tap(key): events({"type": "tap", "key": key})
def click(rect): x, y = at(rect, 0.5, 0.7); events({"type": "tap", "x": x, "y": y})
def menu(key, entry): events({"type": "secondary-click", "key": key}); events({"type": "tap", "key": entry})
def tell(name, ok, note=""):
    global failed
    try: ok = ok()
    except KeyError as missing: ok, note = False, "not there: %s %s" % (missing, note)
    failed += not ok
    all = page()
    print("PASS" if ok else "FAIL", name, note, "| projects:", projects(all), "| terminals:", {names.get(k, k): v for k, v in panes(all).items()}, "| right side of:", right(), places(all), "| keyboard:", names.get(keyboard(), keyboard()), flush=True)
def all_of(): a = page(); return [projects(a), panes(a), places(a), right(), keyboard()]
KEY = next(k for k in page() if k.startswith("project-environment:") and k.endswith("/" + ONE))[8:]
def side_of(name): return KEY[:-len(ONE)] + name
SHOP, DOCS = side_of(ONE), side_of(TWO)
def sidebar(p): return at(bounds("project-" + p), 0.4)
def in_row(key):
    # In a narrow project the row shows one tab: it is scrolled by hand to the one that is meant.
    for _ in range(4):
        strip, r = bounds("session-tabs-" + SHOP), of("tab-")[key]
        if strip[0] - 1 <= r[0] and r[0] + r[2] * 0.4 < strip[0] + strip[2]: break
        print("  the row is scrolled to", names[key])
        events({"type": "wheel", "x": strip[0] + strip[2] / 2, "y": strip[1] + 14, "dx": strip[0] - r[0], "dy": 0}); time.sleep(0.5)
    return at(r, 0.3)
def put(key, by, side_): start = in_row(key); return drag(start, side(by, side_))
def show(key): x, y = in_row(key); events({"type": "tap", "x": x, "y": y})

if len(sys.argv) > 2 and sys.argv[1] == "again":
    old = json.load(open(sys.argv[2])); names = old["names"]
    print("RESTART DONE"); now = all_of(); tell("after closing and opening everything stands as before", lambda: now == old["all"], "" if now == old["all"] else str(old["all"])); shot("trial-9-opened-again")
    if now != old['all']: sys.exit(1)
    from response import measure
    measure(S, SHOTS, keyboard, panes, tap, events, shot, SHOP)
    sys.exit(0)

if sys.argv[1:] == ["looks"]:
    # The row of the right side at its narrowest, a file and a change in it, and a question with a choice.
    names = {}
    def nodes(node=None):
        node = node or json.loads(rune("tree"))["tree"]["accessibility"]
        yield node
        for child in node.get("children") or []: yield from nodes(child)
    def named(name, role=""): return next(([round(b) for b in n["bounds"]] for n in nodes() if n.get("name") == name and role in n.get("role", "")), None)
    def mouse(point):
        if HAND: subprocess.run([MOUSE, "drag", *(str(v) for v in (point[0] + OX, point[1] + OY) * 2)]); release(point)
        else: events({"type": "tap", "x": point[0], "y": point[1]})
    def pages(): all = page(); return [k for k in all if k.startswith("tab-") and "tab" == all[k].get("role") and ":" not in k]
    def add(name): tap("panel-add-button"); item = named(name, "menu"); item and mouse(at(item)); time.sleep(0.5)
    tap("project-" + SHOP)
    for width in (None, 480, 364):
        if width:
            start = at(bounds("panel-edge"))
            drag(start, (start[0] + bounds("panel-bar")[2] - width - 1, start[1]))
        a = page(); bar = bounds("panel-bar", a); first = bounds("tab-overview", a)
        tell("Overview first, project named once in its card at " + str(width or "normal"),
             lambda: (not width or abs(bar[2]-width)<=1) and first[0]==bar[0]+8
             and bounds("context-project",a)[1]<bounds("context-machine",a)[1]
             and any(n.get("name")==ONE for n in a["context-project"]["children"])
             and "context-folder" not in a, str(bar))
        shot("overview-" + str(width or "normal"))
    add("Files"); old = pages()
    tell("the right side at its narrowest has its tabs", lambda: {"tab-agents", "tab-issues", "tab-files"} <= set(old), str({k: bounds(k) for k in old}))
    def in_strip(key):
        strip, r = bounds("panel-tab-strip"), bounds(key)
        if not (strip[0] - 1 <= r[0] and r[0] + r[2] <= strip[0] + strip[2] + 1):
            events({"type": "wheel", "x": strip[0] + strip[2] / 2, "y": strip[1] + 14, "dx": strip[0] - r[0], "dy": 0}); time.sleep(0.5)
        return at(bounds(key))
    for t in ("tab-agents", "tab-issues", "tab-files"):
        mouse(in_strip(t)); tell("a click in the middle of %s opens it and closes none" % t, lambda: shown()["0"] == [t[4:]] and pages() == old, str(shown()))
        shot("trial-10-narrow-" + t[4:])
    r = named("README.md"); r and mouse(at(r)); time.sleep(1); shot("trial-11-narrow-file")
    add("Changes"); time.sleep(1); shot("trial-11-narrow-changes")
    r = named("README.md"); r and mouse(at(r)); time.sleep(1); shot("trial-11-narrow-change")
    # Two places too narrow for the list and the file side by side: they take turns.
    start = at(bounds("panel-edge")); drag(start, (start[0] - 190, start[1])); in_strip("tab-files"); menu("tab-files", "panel-split-right"); time.sleep(0.5)
    tell("Files has a narrow place of its own", lambda: len(places()) == 2 and all(r[2] < 300 for r in places().values()), str(shown()))
    shot("trial-12-the-list-alone")
    files = max(places().values(),key=lambda b:b[0]); r = next(n['bounds'] for n in nodes() if n.get('name')=='README.md' and inside(n['bounds'],files))
    mouse(at(r)); time.sleep(1); shot("trial-12-the-file-alone")
    tell("README clicked in the 274-point Files tree opens in the previous preview; list stays beside it",lambda: any(k.startswith('file-') and k.endswith('/README.md') for k in shown()['0']) and shown()['1']==['files'] and 'changes-diff' not in page(),str(shown()))
    tap("attention"); ask = next((k for k in page() if k.startswith("ask-") and "plan" in (page()[k].get("name") or "")), None)
    ask and tap(ask); shot("trial-13-a-choice-in-the-dark")
    tell("the question in Attention has its choice", lambda: any("radio" in n.get("role", "") for n in nodes()))
    print("LOOKS DONE,", failed, "failed"); sys.exit(failed)

def done(n):
    print(n, "DONE,",failed,"failed"); sys.exit(failed)
def shot_tree(name):
    shot(name); json.dump(json.loads(rune("tree"))["tree"]["accessibility"], open(SHOTS+"/"+name+".json","w"))
def get_tabs(): return sorted(of("tab-").keys(), key=lambda k: of("tab-")[k][0])
def rows(): return {k:v for k,v in starting("session-tabs-").items() if not k.endswith('-free')}
def grip(k):
    p=panes()[k]; a=page()
    key=next(key for key,v in rows().items() if inside(v,p))
    return at(bounds("session-tabs-"+key+"-free",a))
def panel_order(s,k,where):
    a,b=panes()[s],panes()[k]; i=int(where in ('bottom','top')); j=1-i
    if where in ('bottom','right'): a,b=b,a
    return abs(b[i]-a[i]-a[2+i]-8)<=1.1 and abs(a[j]-b[j])<1 and abs(a[2+i]-b[2+i])<2
names={}
if sys.argv[1:2]==['old']:
    old=sys.argv[2]; _,_,(k,l,m)=json.load(open(SHOTS+"/ids.json"))
    shot_tree('migration-'+old)
    tell(old+': split becomes rows, keeps focus, and other tab is in the first',lambda: len(rows())==(3 if old=='trial' else 2) and of('tab-')[m][1]==of('tab-')[k][1] and keyboard()==l and panel_order(l,k,'bottom' if old=='trial' else 'right'))
    done('MIGRATION')
tap("project-"+SHOP)
LINE=[k for k in get_tabs() if k.startswith('terminal:')][:3]; S1,S2,S3=LINE
names=dict(zip(LINE,['A','B','C']));show(S1)
if sys.argv[1:2]==['style']:
    theme=sys.argv[2]
    def toggle(shift,visible):
        before=keyboard(); key='panel' if shift else 'sidebar'
        events({'type':'key','name':'b','logo':True,'shift':shift})
        tell(theme+' shortcut: '+key+(' opens' if visible else ' closes')+' without stealing the keyboard',lambda:(bounds(key)[2]>0)==visible and keyboard()==before and before is not None)
    shot_tree(theme+'-one-open')
    toggle(True,False); shot_tree(theme+'-one-closed')
    toggle(False,False); shot_tree(theme+'-one-alone'); toggle(False,True)
    put(S2,S1,'right'); put(S3,S2,'bottom')
    tell(theme+' eight points around and between all three panes',lambda:len(panes())==3 and panel_order(S3,S2,'bottom') and abs(panes()[S2][0]-panes()[S1][0]-panes()[S1][2]-8)<=1 and panes()[S1][1]==8 and sum(panes()[S1][1::2])==832 and sum(panes()[S2][::2])==1392)
    shot_tree(theme+'-three-closed'); toggle(True,True); shot_tree(theme+'-three-open')
    print(theme,'style:',failed,'failed');sys.exit(failed)
if sys.argv[1:]==['agents']:
    menu('tab-'+S2,'tab-menu-open-below'); tap('new-session-1'); tap('harness-pi'); time.sleep(4)
    agent=next(k for k in panes() if k.startswith('session:')); names[agent]='Pi'
    tell('plus in the lower panel opens Pi there',lambda: over(S1,agent,panes()) and keyboard()==agent)
    parent=agent; pid=parent.rsplit(':',1)[1]
    child=subprocess.check_output(['bun','acceptance/src/main.ts','exec','split','repos/market','env','VIBEST_SESSION_ID='+pid,'vibest','run','--runtime','hc','--harness','pi','--agent','general','--title','Order helper','--','Reply with Ready.'],text=True)
    print('started scripted helper:',child,flush=True);time.sleep(6)
    tap('tab-agents');shot_tree('helpers');card=next(k for k in page() if k.startswith('agent-') and ':ses_' in k and k.startswith('agent-'+parent.split(':')[1]))
    agent='session:'+card[6:];names[agent]='helper';tap(card);shot_tree('agent-in-lower-panel')
    tell('Agents opens an unplaced helper in the lower panel last used',lambda: keyboard()==agent and over(S1,agent,panes()))
    tap('back-to-starter');tell('Back returns to the parent and its helpers',lambda: keyboard()==parent and card in page())
    tap('tab-'+S1);tell('the plain terminal above keeps the last conversation’s helpers',lambda:keyboard()==S1 and card in page())
    tap(card);shot_tree('agent-in-existing-panel')
    tell('Agents finds its tab below from the top panel',lambda: over(S1,agent,panes()) and keyboard()==agent)
    tap('project-'+DOCS); tap('project-'+SHOP);tell('sidebar returns to the same agent and rows',lambda: keyboard()==agent and over(S1,agent,panes()))
    done('AGENTS')
json.dump([SHOP,DOCS,LINE],open(SHOTS+'/ids.json','w'))
tell('one panel with three tabs',lambda:len(rows())==1 and keyboard()==S1)
tap('toggle-panel'); shot_tree('start')
for i,where in enumerate(['left','right','top','bottom']):
    put(S2,S1,where)
    tell('tab to the '+where+' makes a rounded panel, eight apart',lambda: panel_order(S2,S1,where) and len(rows())==2 and keyboard()==S2)
    shot_tree('drag-'+where)
    dest=side(S1,'middle') if i%2==0 else at(bounds('tab-'+S1),.4)
    drag(tab(S2),dest)
    tell('last tab onto '+('middle' if i%2==0 else 'row')+' removes panel and selects the moved tab', lambda:len(rows())==1 and list(panes())==[S2])
    show(S1)
menu('tab-'+S2,'tab-menu-open-right');tell('Open to the right moves just that tab',lambda:panel_order(S2,S1,'right'))
drag(grip(S2),side(S1,'bottom')); tell('empty row space moves a whole panel below',lambda:panel_order(S2,S1,'bottom'))
drag(grip(S2),side(S1,'middle'));tell('drop in the middle exchanges panels',lambda:panel_order(S2,S1,'top'))
drag(grip(S2),side(S1,'middle'))
tap('pane-zoom-'+S2); tell('maximize this panel',lambda: list(panes())==[S2]);shot('maximized')
tap('pane-zoom-'+S2); tell('restore both panels',lambda:panel_order(S2,S1,'bottom'))
a=panes()[S1]; gap=(a[0]+a[2]*.4,a[1]+a[3]+4); drag(gap,(gap[0],gap[1]+45));tell('resize the terminal panels',lambda:panes()[S1][3]>a[3]+35)
menu('tab-'+S2,'tab-menu-open-below');time.sleep(1);shot_tree('alone-opens-terminal')
S4=next(k for k in panes() if k not in LINE); names[S4]='new'
tell('Open below on an only tab starts another terminal',lambda:over(S2,S4,panes()) and keyboard()==S4)
tap('new-session-1');tap('new-terminal');time.sleep(1);S5=next(k for k in panes() if k not in LINE+[S4]);names[S5]='plus'
tell('plus of middle panel opens a tab only in it',lambda:over(S1,S5,panes()) and over(S5,S4,panes()) and keyboard()==S5)
tap('toggle-panel');drag(sidebar(DOCS),at(projects()[ONE],.94,.5));D=next(k for k in panes() if k not in LINE+[S4,S5]);names[D]='D'
def overview_of(name): return any(n.get('name')==name for n in page()['context-project']['children'])
tell('two projects and four terminals; Overview follows new project',lambda: len(rows())==4 and right()==[TWO] and overview_of(TWO))
shot_tree('overview-second-project')
click(panes()[S5]);tell('click into a panel changes Overview and keyboard',lambda:right()==[ONE] and keyboard()==S5 and overview_of(ONE))
shot_tree('four-terminals-dark')
for zone,dest in [('side',side(D,'right')),('middle',side(D,'middle')),('row',at(bounds('tab-'+D),.35))]:
    old=panes(); seen=drag(tab(S5),dest,False,'refused-'+zone)
    tell('foreign '+zone+' shows refusal and no shading or insertion',lambda:not seen and 'cannot-drop' in page())
    release(dest);tell('drop leaves both projects alone',lambda:panes()==old and 'cannot-drop' not in page())
dest=side(D,'middle');drag(tab(S5),dest,False)
for name,point,refused in [('own panel',side(S1,'right'),False),('sidebar',sidebar(SHOP),True),('own row',at(bounds('tab-'+S1),.4),False)]:
    x,y=point;events({'type':'move','x':x,'y':y},{'type':'move','x':x+1,'y':y,'t':.1})
    tell('the same drag over '+name+' changes its feedback',lambda: ('cannot-drop' in page())==refused and bool(shade())!=refused, str(shade()))
events({'type':'key','name':'Escape'});release(point)
tell('Escape leaves both projects as they were',lambda:panes()==old and not shade() and 'cannot-drop' not in page())
dest=side(D,'middle'); seen=drag(at(bounds('tab-issues'),.35),dest,False)
tell('a right-side tab over a terminal gets the same refusal',lambda: not seen and 'cannot-drop' in page());release(dest)
drag(sidebar(DOCS),at(projects()[ONE],.5,.5)); tell('move project from its sidebar row, including all its panels',lambda:before(D,S1,panes()) and len(rows())==4)
drag(sidebar(DOCS),at(projects()[ONE],.5,.5)); click(panes()[S1]);drag(at(bounds('tab-issues'),.3),at(places()['0'],.5,.92)); r=places()
tell('right side splits independently',lambda:len(r)==2 and right()==[ONE]);click(panes()[D]);tell('other project keeps an undivided right side',lambda:right()==[TWO] and len(places())==1)
click(panes()[S1]); tell('returning brings both pages back',lambda:right()==[ONE] and places()==r)
shot_tree('all-three-dark');json.dump({'all':all_of(),'names':names},open(os.environ['LEFT'],'w'))
done('TRIAL')
