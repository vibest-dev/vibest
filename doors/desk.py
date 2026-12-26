"""Operate one Rune window; save the frames at their observed times."""
import json, os, shutil, subprocess as sp, sys, time
from pathlib import Path

part = sys.argv[1]
root = Path(__file__).resolve().parents[1]
out = Path(os.environ['OUT']) / part
out.mkdir(exist_ok=True)
frames = Path('/tmp') / ('round-four-' + part)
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

def press(name,period=.36): act({'type':'key','name':name},period)
def type_in(text): act({'type':'type','text':text},.35)
def control(name,prefix):
    _,nodes,keys=tree()
    k=next((n['key'] for n in nodes if n.get('name')==name and n['key'] in keys),None)
    return k or first(prefix)
def click(name,prefix,period=.6):
    k=control(name,prefix)
    if k: return tap(k,period)
    note('not found',name)
    return False

def talk(harness,sid):
    def show(name): save(harness+'-'+name)
    def say(words,period):
        if not click('Message','chat-field-',.15): return False
        type_in(words)
        press('Enter',period)
        return True
    tab=next((k for k in tree()[2] if k.startswith('tab-') and sid in k),None)
    if not tab:
        note('no tab',harness);return
    tap(tab,1.4)
    show('01-tab')
    if not first('chat-field-'): click('Chat','pane-chat-',1.1)
    show('02-chat')
    if not first('chat-field-'): return
    if k:=first('chat-frame-'):
        act({'drop_files':{'paths':[str(out.parent/'doors.png')],'key':k}},.9)
        show('03-sign')
    say('What is in the picture? Confirm the time on the sign.',4)
    show('04-sign-reply')
    say('Write a long answer about the old sign.',2.2)
    show('05-working')
    say('Hold the update until the venue calls.',.9)
    show('06-waiting')
    if click('Take back','chat-back-',.75): show('07-back')
    if first('chat-field-'):
        click('Message','chat-field-',.12)
        type_in(' Doors at 6, not 7.')
        press('Enter',.8)
        show('08-correction')
        if click('Send now','chat-now-',1.2): show('09-now')
    watch(3.2)
    show('10-later')
    if any(n.get('name')=='Stop' for n in tree()[1]): click('Stop','chat-button-',2)
    if click('Terminal','pane-term',1.3):
        show('11-terminal')
        click('Chat','pane-chat-',1.2)
        show('12-return')
    say('Wait a while for the venue.',2.5)
    show('13-wait')
    if click('Stop','chat-button-',2): show('14-stop')
    say('Ask me a question about where the door time should go.',4.1)
    show('15-question')
    if click('Open terminal','pane-term',1.5):
        show('16-options')
        press('Down',.5)
        show('17-choice')
        press('Enter',3.3)
        show('18-answer')
        click('Chat','pane-chat-',1)
        show('19-answered')

def tour():
    row('shop')
    save('desk')
    ids={s['harness']:s['sessionId'] for s in json.loads((out.parent/'sessions.json').read_text())['data']}
    for name in ['grok','agy']:
        if name not in ids: note('not listed',name); continue
        try: talk(name,ids[name])
        except sp.CalledProcessError as e: note('input error',e.stdout[:180],e.stderr[:180])
args=['--realtime','--scale','1'] if sys.platform=='linux' else []
p=sp.Popen([str(exe),*args,'--inspect-socket',sock,'--size','1560x864','--theme','light'],stdout=open(out/'stdout.txt','w'),stderr=open(out/'stderr.txt','w'))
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
            sp.run(['ffmpeg','-hide_banner','-loglevel','error','-i',str(f),'-vf','scale=1040:-2',str(f.with_suffix('.jpg'))],check=True)
        (frames/'times.txt').write_text(''.join(f"file '{f.name}'\nduration {(seq[i+1][1] if i+1<len(seq) else ended+.6)-ts:.3f}\n" for i,(f,ts) in enumerate(seq)))
        shutil.copy(frames/'times.txt',out/'times.txt')
        sp.run(['ffmpeg','-hide_banner','-loglevel','error','-f','concat','-i',str(frames/'times.txt'),'-c:v','libx264','-pix_fmt','yuv420p','-preset','veryfast','-crf','16',str(out/'window.mp4')],check=True)
