"""Operate one Rune window; save the frames at their observed times."""
import json, os, shutil, subprocess as sp, sys, time
from pathlib import Path

part = sys.argv[1]
root = Path(__file__).resolve().parents[1]
out = Path(os.environ['OUT']) / part
out.mkdir(exist_ok=True)
frames = Path('/tmp') / ('round-two-' + part)
frames.mkdir(exist_ok=True)
sock = str(frames / 'inspect.sock')
exe = root / 'packages/desktop/target/debug/vibest-desktop'
clock = time.monotonic
start = clock()
log = open(out / 'actions.txt','w')
seq = []
def note(*a):
    print(round(clock()-start,3), *a, file=log, flush=True)
def inspect(cmd,*args):
    return sp.run(['rune','inspect',cmd,'--socket',sock,*args],capture_output=True,text=True,timeout=15,check=True).stdout
def shot():
    f = frames / ('%04d.png' % len(seq))
    inspect('snap',str(f))
    seq.append((f,clock()))
def watch(period):
    until = clock() + period
    while clock() < until:
        then = clock()
        shot()
        time.sleep(max(0, min(.3-(clock()-then), until-clock())))
def walk(n):
    yield n
    for child in n.get('children',[]): yield from walk(child)
def tree():
    t = json.loads(inspect('tree','--compact'))['tree']
    nodes = [n for n in walk(t['accessibility']) if 'key' in n]
    return t,nodes,[e.get('key','') for e in t['elements'] if e.get('key')]
def save(name):
    shot()
    shutil.copy(seq[-1][0],out/(name+'.png'))
    t,n,k = tree()
    (out/(name+'.json')).write_text(json.dumps({'ui':[[e.get('key'),e.get('name'),e.get('states')] for e in n], 'elements':[[e.get('key'), e.get('rect')] for e in t['elements'] if e.get('key')]}))
    note('picture',name)
def act(event,period=.52):
    then=clock()
    inspect('input','--compact',json.dumps([event]))
    sent=clock()
    shot()
    for label in ('tab-session:', 'tab-terminal:', 'project-', 'change-Staged-', 'pull-https:', 'Enter'):
        if event.get('key',event.get('name','')).startswith(label):
            dest = out/'first'
            dest.mkdir(exist_ok=True)
            shutil.copy(seq[-1][0], dest / seq[-1][0].name)
    note(event,'input and first snap ms',round(1000*(sent-then)), round(1000*(clock()-then)),seq[-1][0].name)
    watch(period)
def tap(key,period=.52):
    if key not in tree()[2]:
        note('not on screen',key)
        return False
    act({'type':'tap','key':key},period)
    return True
def cmd(text):
    act({'type':'type','text':text})
    act({'type':'key','name':'Enter'},1.15)
def panel(index):
    if tap('panel-add-button'):
        save('menu'+str(index))
        label = {2:'Files',3:'Changes',4:'PRs'}[index]
        key = next((r['key'] for r in tree()[1] if r['key'].startswith('panel-add-item') and r.get('name') == label),None)
        if key: tap(key,1.7)
        else: note('not in menu',label)
def row(name):
    n = tree()[1]
    key = next((r['key'] for r in n if r['key'].startswith('project-') and str(r.get('name','')).lower().startswith(name)),None)
    if key: tap(key,1.1)
    else: note('no row',name)
def first(prefix): return next((k for k in tree()[2] if k.startswith(prefix)),None)
def terminal():
    if not tap('new-session'): return False
    return tap('new-terminal',1.7)
def tour():
    save('01-open')
    row('shop'); save('02-shop')
    tabs = [k for k in tree()[2] if k.startswith('tab-session:')]
    if part == 'start':
        for i,k in enumerate(tabs):
            tap(k); save(f'03-agent{i}')
            if tap(k.replace('tab-', 'pane-chat-')): save(f'04-chat{i}')
        if tap('tab-agents'):
            save('05-agents')
            if k := first('agent-'):
                tap(k,1); save('05-helper')
                if tabs: tap(tabs[0]); save('05-main')
        if terminal():
            cmd('pwd; git status --short; node test/cart.test.js && echo Cart-ok'); save('06-check')
        row('help'); save('07-help')
        if k := first('tab-session:'):
            tap(k.replace('tab-', 'pane-chat-')); save('08-question')
        row('shop'); save('09-back')
        if tabs: tap(tabs[0]); save('10-main')
        if k := first('tab-terminal:'): tap(k); save('11-terminal')
    else:
        row('help'); save('12-help')
        watch(2.2); save('12-still')
        act({'type':'move','x':750,'y':410}); save('12-clear')
        row('shop'); save('13-back')
        panel(2); save('14-files')
        if not tap('changed-test/cart.test.js'):
            tap('test'); tap('test/cart.test.js')
        save('15-file')
        if tap('files-search'):
            act({'type':'type','text':'cart'}); save('16-find')
            if tap('filter-src/cart.js'): save('17-source')
        panel(4); save('18-pulls')
        if (k := first('pull-https://')) and tap(k,1.6):
            save('19-pull')
            for section in ['Changes','Checks']:
                if tap('pull-section-'+section,1.2): save('20-'+section)
        panel(3); save('21-changes')
        note('changes', [k for k in tree()[2] if k.startswith(('change-', 'commit'))][:10])
        if tap('change-Unstaged-README.md'): save('22-draft')
        if tap('change-Staged-test/cart.test.js'): save('23-test')
        if tap('commit-message'):
            act({'type':'type','text':'Check free delivery at the threshold'}); save('24-message')
            act({'type':'key','name':'Enter'},2); save('25-after')
        if k := first('tab-terminal:'): tap(k)
        elif not terminal(): return
        cmd('git log -1 --oneline; git status --short'); save('26-done')

args=['--realtime','--scale','1'] if sys.platform=='linux' else []
p=sp.Popen([str(exe),*args,'--inspect-socket',sock,'--size','1340x830','--theme','light'],stdout=open(out/'stdout.txt','w'),stderr=open(out/'stderr.txt','w'))
try:
    time.sleep(4)
    tour()
except sp.CalledProcessError as e:
    note(e.stderr[:500],e.stdout[:500]); raise
finally:
    p.terminate(); p.wait(timeout=10)
    ended=clock()
    if seq:
        for f in [*out.glob('*.png'),*out.glob('first/*.png')]:
            sp.run(['ffmpeg','-hide_banner','-loglevel','error','-i',str(f),'-vf','scale=800:-2',str(f.with_suffix('.jpg'))],check=True)
        (frames/'times.txt').write_text(''.join(f"file '{f.name}'\nduration {(seq[i+1][1] if i+1<len(seq) else ended+.6)-ts:.3f}\n" for i,(f,ts) in enumerate(seq)))
        shutil.copy(frames/'times.txt',out/'times.txt')
        sp.run(['ffmpeg','-hide_banner','-loglevel','error','-f','concat','-i',str(frames/'times.txt'),'-c:v','libx264','-pix_fmt','yuv420p','-preset','veryfast','-crf','16',str(out/'window.mp4')],check=True)
