"""Operate one Rune window; save the frames at their observed times."""
import json, os, shutil, subprocess as sp, sys, time
from pathlib import Path

part = sys.argv[1]
root = Path(__file__).resolve().parents[1]
out = Path(os.environ['OUT']) / part
out.mkdir(exist_ok=True)
frames = Path('/tmp') / ('round-seven-' + part)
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
    for label in ('tab-session:', 'tab-terminal:', 'project-', 'change-Unstaged-', 'pull-https:', 'Enter'):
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
def row(name):
    n = tree()[1]
    key = next((r['key'] for r in n if r['key'].startswith('project-') and str(r.get('name','')).lower().startswith(name)),None)
    if key: tap(key,1.1)
    else: note('no row',name)
def first(prefix): return next((k for k in tree()[2] if k.startswith(prefix)),None)
def by_name(prefix):
    key = next((n['key'] for n in tree()[1] if str(n.get('name','')).lower().startswith(prefix)),None)
    if key: return tap(key)
    note('no label',prefix)
def panel(index):
    if tap('panel-add-button'):
        save('menu'+str(index))
        label = {2:'Files',3:'Changes',4:'PRs'}[index]
        key = next((r['key'] for r in tree()[1] if r['key'].startswith('panel-add-item') and r.get('name') == label),None)
        if key: tap(key,1.7)
        else: note('not in menu',label)
def comment(line, text):
    rect=next(el['rect'] for el in tree()[0]['elements'] if el.get('key') == 'diff-lines')
    x,y=int(rect[0])+13,int(rect[1])+10+20*line
    act({'type':'move','x':x,'y':y})
    save('hover'+str(line))
    act({'type':'click','x':x,'y':y})
    save('pressed'+str(line))
    fields=[k for k in tree()[2] if 'comment' in k]
    note('comment controls',fields)
    if not fields: return False
    act({'type':'type','text':text}); save('typed'+str(line))
    if not (by_name('add comment') or by_name('save comment') or by_name('add note')):
        act({'type':'key','name':'Enter'})
    save('added'+str(line))
    return True

def tour():
    row('shop')
    if k := first('tab-session:'):
        tap(k); tap(k.replace('tab-','pane-chat-'))
    save('lead')
    panel(3); save('changes')
    if not tap('change-Unstaged-policy.txt',1.2): return
    save('policy')
    if not first('diff-lines'):
        tap('change-Unstaged-policy.txt',1); save('policy-again')
    if first('diff-lines'):
        if tap('changes-toggle-list'): save('wide')
        if comment(4,'Update the counter notice too.'):
            comment(5,'Keep refunds on the card.')
    panel(2); save('files')
    if tap('files-search'):
        act({'type':'type','text':'14 days'},.9); save('words')
        for _ in range(7): inspect('input','--compact','[{"type":"key","name":"Backspace"}]')
        act({'type':'type','text':'counter'},.9); save('filename')
        if by_name('counter.txt'): save('counter')
    if not tap('tab-changes'): panel(3)
    save('review')
    if by_name('send comment') or by_name('send 2') or by_name('send review'):
        watch(3); save('sent')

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
        for f in out.glob('*.png'):
            sp.run(['ffmpeg','-hide_banner','-loglevel','error','-i',str(f),'-vf','scale=740:-2',str(f.with_suffix('.jpg'))],check=True)
        (frames/'times.txt').write_text(''.join(f"file '{f.name}'\nduration {(seq[i+1][1] if i+1<len(seq) else ended+.6)-ts:.3f}\n" for i,(f,ts) in enumerate(seq)))
        shutil.copy(frames/'times.txt',out/'times.txt')
        sp.run(['ffmpeg','-hide_banner','-loglevel','error','-f','concat','-i',str(frames/'times.txt'),'-c:v','libx264','-pix_fmt','yuv420p','-preset','veryfast','-crf','16',str(out/'window.mp4')],check=True)
