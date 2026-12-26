"""Operate one Rune window; save the frames at their observed times."""
import json, os, shutil, subprocess as sp, sys, time
from pathlib import Path

part = sys.argv[1]
root = Path(__file__).resolve().parents[1]
out = Path(os.environ['OUT']) / part
out.mkdir(exist_ok=True)
frames = Path('/tmp') / ('dispatch-' + part)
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

shop=Path.home()/'shop'
backend=out.parent
lead=json.loads((backend/'sessions.json').read_text())['data'][0]['sessionId']
sids=[s['sessionId'] for s in json.loads((backend/'ten.json').read_text())['data']]
def sample(label):
    with open(out/'cost.tsv','a') as log:
        for pid in Path('/proc').glob('[0-9]*'):
            try:
                name=(pid/'comm').read_text().strip()
                if pid.name!=str(p.pid) and not name.startswith('vibestd'): continue
                s=(pid/'stat').read_text().split()
                now=float(Path('/proc/uptime').read_text().split()[0]); hz=os.sysconf('SC_CLK_TCK')
                print(label,pid.name,name,round(now-int(s[21])/hz,2),int(s[23])*os.sysconf('SC_PAGESIZE')//1024,int(s[13])/hz,int(s[14])/hz,sep='\t',file=log)
            except FileNotFoundError: pass
    note('sample',label)
def snapshot(name):
    shutil.copy(seq[-1][0],out/(name+'.png'))
def hit(event,label,period=.5):
    i=len(seq); act(event,period)
    shutil.copy(seq[i][0],out/(label+'-first.png'))
    snapshot(label+'-end')
def visit(sid,name):
    k=next((k for k in tree()[2] if k.startswith('tab-') and sid in k),None)
    if not k: note('no tab',sid);return False
    try:hit({'type':'tap','key':k},name,.85)
    except sp.CalledProcessError:
        item=k.replace('tab-','listed-',1)
        for button in ['tabs-after','tabs-before']:
            if not tap(button,.32): continue
            if item in tree()[2]:
                save('menu-'+name);hit({'type':'tap','key':item},name,.8);break
            press('Escape',.25)
        else:return False
    if not first('chat-field-'): click('Chat','pane-chat-',.8)
    return True
def talk():
    candidates=[s for s in sids if s!=lead]
    if len(candidates)<2:return
    if not visit(candidates[0],'write'):return
    if not click('Message','chat-field-',.2):return
    type_in('Dispatch by ')
    for i,c in enumerate('1600'):
        hit({'type':'type','text':c},'quiet%d'%i,1)
    sample('before-busy')
    for sid in candidates[1:5]:
        sp.run(['vibest','send',sid,'Write a long answer about dispatch.'],cwd=shop,timeout=10)
    watch(2);save('writing')
    for i,c in enumerate(' UTC'):
        hit({'type':'type','text':c},'busy%d'%i,1)
    sample('busy')
    hit({'type':'key','name':'Enter'},'posted',4)
    save('posted-final')
    type_in('Write a long answer about the shop.')
    press('Enter',2.2)
    if click('Message','chat-field-',.15):
        type_in('Hold the dispatch note until the van arrives.')
        hit({'type':'key','name':'Enter'},'queued',.9)
        save('waiting')
        if k:=control('Take back','chat-back-'):
            hit({'type':'tap','key':k},'back',.75)
            save('withdrawn')
    sample('after-queue')
def operate():
    save('project')
    try:talk()
    except Exception as e:note('typing error',repr(e))
    for i,sid in enumerate(sids):
        try: visit(sid,'switch%02d'%i)
        except sp.CalledProcessError as err:note('tap failed',err.stderr[:160]); continue
    save('after-ten')
    visit(lead,'short');save('short-chat')
def pause(until):time.sleep(max(0,start+until-clock()))
def movie(title):
    if not seq:return
    times=out/(title+'.txt')
    times.write_text(''.join(f"file '{f}'\nduration {min(.85,(seq[i+1][1] if i+1<len(seq) else ts+.65)-ts):.3f}\n" for i,(f,ts) in enumerate(seq)))
    sp.run(['ffmpeg','-loglevel','error','-f','concat','-safe','0','-i',str(times),'-c:v','libx264','-pix_fmt','yuv420p','-preset','veryfast','-crf','16',str(out/(title+'.mp4'))],check=True)
    for f in out.glob('*.png'):
        if not f.with_suffix('.jpg').exists():sp.run(['ffmpeg','-loglevel','error','-i',str(f),'-vf','scale=1040:-2',str(f.with_suffix('.jpg'))],check=True)
def resume():
    save('later')
    act({'type':'wheel','key':'session-tabs','dx':20000},.5)
    if tap('tabs-after',.5):save('hundred');press('Escape',.4)
    try:visit(sids[-1],'near')
    except Exception as e:note('near',repr(e))
    visit(lead,'long');save('long-chat')
    note('late keys',tree()[2][:95])
    if k:=control('Terminal','pane-term'):
        hit({'type':'tap','key':k},'term',1)
        if k:=control('Chat','pane-chat-'):hit({'type':'tap','key':k},'reopen',1.5)
    save('last')
start=clock()
p=sp.Popen([str(exe),'--realtime','--scale','1','--inspect-socket',sock,'--size','1560x864','--theme','light'],stdout=open(out/'stdout.txt','w'),stderr=open(out/'stderr.txt','w'))
try:
    for at in [.18,.5,1,2,4]:
        pause(at)
        try: shot();snapshot('start'+str(at));note('start',at,len(seq))
        except sp.CalledProcessError as err: note('not ready',at,err.stderr[:100])
    sample('started')
    try:operate()
    except Exception as err:note('early',repr(err))
    sample('early');movie('morning')
    print('early walk complete',flush=True)
    pop=sp.Popen(['python3',str(root/'dispatch/load.py')],stdout=open(out/'seed.txt','w'),stderr=sp.STDOUT)
    pause(600);sample('10min')
    pause(1290);sample('21min')
    print('load return code',pop.poll(),flush=True)
    sp.run(['bash',str(root/'dispatch/terminal.sh'),'stock'],cwd=shop,timeout=80)
    try:resume()
    except Exception as e:note('late',repr(e))
finally:
    sample('finish');p.terminate();p.wait(timeout=10);movie('desk')
