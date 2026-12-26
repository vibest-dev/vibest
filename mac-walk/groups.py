"""Operate one Vibest window before and after a real restart in an isolated slot."""
import json
import os
from pathlib import Path
import subprocess
import sys
import time

shots = Path(os.environ['SHOTS'])

def rune(command, *args):
    return subprocess.check_output(['rune', 'inspect', command, '--socket', os.environ['SOCK'], '--compact', *args], text=True)

def events(*steps):
    rune('input', json.dumps(steps))
    time.sleep(.75)

def tap(key):
    events(dict(type='tap', key=key))

def walk(node):
    yield node
    for child in node.get('children') or []:
        yield from walk(child)

def page():
    root = json.loads(rune('tree'))['tree']['accessibility']
    return {n['key']: n for n in walk(root) if n.get('key')}

def shot(name):
    rune('snap', str(shots / (name + '.png')))
    (shots / (name + '.json')).write_text(rune('tree'))

def point(key, dx=.5, dy=.5):
    x,y,w,h = page()[key]['bounds']
    return x + w*dx, y + h*dy

def drag(source, target, dx, dy):
    x,y = point(source, .35)
    a,b = point(target, dx, dy)
    events(dict(type='down',x=x,y=y),dict(t=.05,type='move',x=x+8,y=y+4),
           dict(t=.2,type='move',x=(x+a)/2,y=(y+b)/2),dict(t=.3,type='move',x=a,y=b),
           dict(t=.35,type='move',x=a+1,y=b),dict(t=.45,type='up',x=a+1,y=b))

def keys(prefix):
    return [k for k in page() if k.startswith(prefix)]

def panels():
    return {k[5:] for k in keys(('pane-terminal:','pane-session:'))}

def check(label, passed):
    print('PASS' if passed else 'FAIL', label, '| panels', panels(), flush=True)
    if not passed:
        raise AssertionError(label)

def active(key):
    return any(node.get('key')==key and node.get('itemSelected') for node in json.loads(rune('tree'))['tree']['elements'])

def rows(project):
    return [n['key'] for n in walk(page()['group-'+project]) if (n.get('key') or '').startswith('session-row-')]

def open_group(project, wanted):
    if ('new-session-'+project in page()) != wanted:
        tap('project-'+project)
    check(('open ' if wanted else 'close ')+project.split('/')[-1], ('new-session-'+project in page()) == wanted)

def run():
    groups = {k.split('/')[-1]:k[6:] for k in keys('group-environment:')}
    check('three projects', set(groups) == {'shop','market','docs'})
    market, docs, shop = [groups[name] for name in ('market','docs','shop')]
    if sys.argv[1:]==['again']:
        shot('14-restart')
        old = json.loads((shots/'layout.json').read_text())
        check('groups, rows, selection and panel survive restart', old == layout(groups))
        root, = old['selected']
        helpers = keys('agent-'+root.split(':')[1]+':ses_')
        check('both helpers are still listed before archive',len(helpers)==2)
        events(dict(type='secondary-click',key=root))
        check('row menu has archive but no bulk close','tab-menu-archive' in page() and 'tab-menu-close-others' not in page())
        tap('tab-menu-archive')
        shot('15-archive-starter')
        tap('question-yes')
        time.sleep(3)
        promoted = ['session-row-session:'+h[6:] for h in helpers]
        shot('16-helpers-promoted')
        check('archive only the starter and keep both helpers in the sidebar', root not in rows(market) and all(k in rows(market) for k in promoted))
        for i,child in enumerate(promoted):
            tap(child)
            shot('17-promoted-'+str(i))
            check('the former helper opens directly as a root',panels()=={child[12:]} and active(child) and 'back-to-starter' not in page())
        print('RESTART DONE')
        return
    for group in [docs,shop]: open_group(group,False)
    open_group(market,True)
    tap(rows(market)[0])
    shell = rows(market)[0]
    for i in range(2):
        tap('new-session-'+market)
        if not i: shot('01-new')
        tap('harness-pi')
        time.sleep(5)
        check('New session starts a root', len(rows(market))==i+2)
    first,second,last = rows(market)
    check('two roots then one plain terminal', first.startswith('session-row-session:') and second.startswith('session-row-session:') and last == shell)
    events(dict(type='move', x=600, y=470))
    check('plain terminal has no close button at rest', 'close-'+shell not in page())
    shot('02-open')
    events(dict(type='move',key=shell))
    check('hover reveals close on that row', 'close-'+shell in page())
    shot('02-hover-close')
    open_group(market,False)
    events(dict(type='move',x=600,y=470))
    events(dict(type='move',key='project-'+market))
    shot('03-hover')
    check('hover lists both sessions and the terminal', 'project-preview' in page() and all(k in page() for k in [first,second,shell]))
    tap(first)
    check('pick in the preview', panels()=={first[12:]} and not rows(market))
    open_group(market,True)
    tap(first)
    drag(second,'terminal-panel-'+market+'-0',.95,.5)
    shot('04-split')
    check('edge makes two panels',panels()=={first[12:],second[12:]} and len(keys('pane-close-'))==2)
    check('right session in use, terminal hidden on the left',active(second) and point('pane-'+first[12:])[0] < point('pane-'+second[12:])[0])
    drag(shell,'terminal-panel-'+market+'-0',.5,.5)
    shot('04-show-here-left')
    check('show here replaces only the left session',panels()=={shell[12:],second[12:]} and active(shell) and point('pane-'+shell[12:])[0]<point('pane-'+second[12:])[0])
    tap(first)
    tap(second)
    tap(first)
    check('clicking a visible session focuses it',active(first) and len(panels())==2)
    tap(shell)
    check('another choice uses only the current panel',panels()=={shell[12:],second[12:]} and active(shell))
    drag(first,'terminal-panel-'+market+'-0',.5,.5)
    shot('05-centre')
    check('centre shows a hidden row',panels()=={first[12:],second[12:]})
    tap('pane-close-'+market+'-1')
    shot('06-closed')
    check('one click leaves one panel and all three rows',panels()=={first[12:]} and not keys('pane-close-') and len(rows(market))==3)
    tap(second)
    check('the other session is still there',panels()=={second[12:]})
    tap(first)
    pid=first.rsplit(':',1)[1]
    for title in ['Order helper','Header helper']:
        print(subprocess.check_output(['bun','acceptance/src/main.ts','exec','split','repos/market','env','VIBEST_SESSION_ID='+pid,'vibest','run','--runtime','hc','--harness','pi','--agent','general','--title',title,'--','Reply with Ready.'],text=True),flush=True)
    time.sleep(6)
    tap('tab-agents')
    shot('07-agents')
    helpers=keys('agent-'+first.split(':')[1]+':ses_')
    check('root lists two helpers',len(helpers)==2)
    for i,helper in enumerate(helpers):
        tap(helper)
        shot(['08-helper','08-next-helper'][i])
        check('helper has the panel and its root stays marked',panels()=={'session:'+helper[6:]} and active(first) and len(rows(market))==3 and 'back-to-starter' in page())
        check('switch helpers in the same list',all(k in page() for k in helpers) and [k for k in helpers if active(k)]==[helper])
    tap('back-to-starter')
    check('breadcrumb returns to the root',panels()=={first[12:]} and helper in page())
    open_group(docs,True)
    other=rows(docs)[0]
    tap(first)
    drag(other,'terminal-panel-'+market+'-0',.95,.5)
    shot('09-projects')
    check('drag a row from another project to an edge',panels()=={first[12:],other[12:]})
    tap('pane-close-'+docs+'-0')
    check('only that project leaves the view',panels()=={first[12:]} and other in rows(docs))
    open_group(docs,False)
    open_group(shop,True)
    tap('tab-issues')
    shot('10-issues')
    check('Issues in the same client','issues-list' in page())
    open_group(shop,False)
    tap(first)
    drag(second,first,.5,.1)
    shot('11-order')
    check('move a session above another',rows(market)==[second,first,shell])
    drag('project-'+docs,'project-'+market,.5,.25)
    shot('12-groups')
    check('move a group',point('project-'+docs)[1]<point('project-'+market)[1])
    events(dict(type='secondary-click',key=second))
    tap('tab-menu-open-below')
    tap('pane-zoom-'+second[12:])
    check('maximize',panels()=={second[12:]} and len(keys('pane-close-'))==1)
    tap(keys('pane-close-')[0])
    check('close a maximized panel',panels()=={first[12:]} and len(rows(market))==3)
    shot('13-final')
    (shots/'layout.json').write_text(json.dumps(layout(groups)))
    time.sleep(2)
    print('GROUPS DONE')

def layout(groups):
    return dict(order=sorted(groups,key=lambda name:point('project-'+groups[name])[1]),
                rows={name:rows(g) for name,g in groups.items()},panels=sorted(panels()),
                selected=[k for k in keys('session-row-') if active(k)])

try:
    run()
except Exception:
    shot('failed-'+('restart' if sys.argv[1:] else 'groups'))
    raise
