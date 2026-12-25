import json, os, subprocess as sp, time, traceback
from pathlib import Path
D, OUT = Path(os.environ['D']), Path(os.environ['OUT'])
repo, plain = D/'repo', D/'plain'
repo.mkdir(); plain.mkdir()
(plain/'test.txt').write_text('first\nA deck\n')
(plain/'build').mkdir(); (plain/'build/skip.txt').write_text('A deck\n')
sp.run(['git','init','-q',str(repo)],check=True)
(repo/'.gitignore').write_text('ignored.txt\n')
(repo/'ignored.txt').write_text('Deck\n')
(repo/'binary').write_bytes(b'\x00Deck\n')
(repo/'src').mkdir()
for n in range(3000): (repo/f'src/f{n:04}.rs').write_text('filler\n')
(repo/'README.md').write_text('# Cards\n\nShuffle the deck\n')
(repo/'example.rs').write_text('let card = 1;\nletter\nletdown\n')
(repo/'logo.svg').write_text('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"\n  viewBox="0 0 100 100">\n<circle cx="50" cy="50" r="40" fill="blue"/>\n</svg>\n')
notes=repo/'notes.txt'
notes.write_text(''.join(f'// line {i}\n' for i in range(1,151))+'A deck\nAnother deck\n'+''.join(f'// line {i}\n' for i in range(153,201)))
sp.run(['git','add','README.md'],cwd=repo,check=True)
case=json.loads(Path('features/files/scripts/search-contents.json').read_text())
checks={}
def check(name, value):
    checks[name]=bool(value)
    (OUT/'checks.json').write_text(json.dumps(checks,indent=2))
    print(name,checks[name],flush=True)
def call(action,*args):
    res=sp.run(['rune','inspect',action,'--socket',str(sock),'--compact',*args],capture_output=True,timeout=15)
    if res.returncode: raise RuntimeError(res.stderr.decode()[:500]+res.stdout.decode()[:300])
    return res.stdout
def event(**e):
    print('event',e,flush=True); call('input',json.dumps([e])); time.sleep(.4)
def tap(key): event(type='tap',key=key)
def tree(): return json.loads(call('tree'))['tree']
def has(rows,key): return any(e.get('key')==key for e in rows)
def wait(test, seconds=6):
    end=time.monotonic()+seconds
    while time.monotonic()<end:
        if test(tree()['elements']): return True
        time.sleep(.15)
    return False
def capture(name):
    t=tree(); (OUT/(name+'.json')).write_text(json.dumps(t)); call('snap',str(OUT/(name+'.png')))
    print(name,'warnings',t.get('warnings'),'keys',[e.get('key') for e in t['elements'] if (e.get('key') or '').startswith(('files-','file-'))][:30],flush=True)
    return t['elements']
def hits(rows): return [e.get('label') for e in rows if (e.get('key') or '').startswith('files-hit-')]
def choose(q):
    if has(tree()['elements'],'files-filter-clear'): tap('files-filter-clear')
    tap('files-search');tap('files-search-Contents');event(type='type',text=q)
    wait(lambda rows: has(rows,'files-lines'))
def open_menu():
    tap('files-more-actions');wait(lambda r: has(r,'files-open-in'))
    event(type='move',key='files-open-in');wait(lambda r: has(r,'files-editor-Zed'))
def scenario(name, fn):
    try: fn()
    except Exception:
        traceback.print_exc();check(name,False)
        try: capture('failed-'+name)
        except Exception: traceback.print_exc()
def steady():
    start=time.monotonic();samples=[];due=10
    while due<=30:
        rows=tree()['elements'];elapsed=time.monotonic()-start
        samples.append([round(elapsed,3),hits(rows)])
        if elapsed>=due:
            capture(f'01-steady-{due}s');due+=10
        time.sleep(.08)
    (OUT/'steady.json').write_text(json.dumps(samples))
    check('uninterrupted hits for 30 seconds',all(lines==samples[0][1] and len(lines)==3 for _,lines in samples))
    call('input',json.dumps([{'type':'tap','key':'files-refresh'}]))
    check('usable during manual refresh',hits(tree()['elements'])==samples[0][1])
    tap('files-hit-0');check('Markdown source',has(capture('02-markdown'),'file-code'))
def work():
    for step in case['events'][3:5]: tap(step['key'])
    start=time.monotonic()
    call('input',json.dumps([{'type':'type','text':'de'},{'type':'type','text':'ck','t':.08}]))
    wait(lambda rows: has(rows,'files-hit-2'))
    elapsed=round(1000*(time.monotonic()-start));print('search and inspect ms',elapsed,flush=True)
    (OUT/'timing.txt').write_text(f'3000 filler files, two edits through Rune inspect to results: {elapsed} ms\n')
    rows=capture('01-contents');check('grouped, ignored and binary absent',hits(rows)==['README.md:3 Shuffle the deck','notes.txt:151 A deck','notes.txt:152 Another deck'])
    scenario('steady',steady)
    tap('files-hit-1');capture('03-line-151')
    notes.write_text('// inserted above\n'+notes.read_text())
    visible=[]
    def moved(rows):
        visible.append(hits(rows));return 'notes.txt:152 A deck' in visible[-1]
    wait(moved,15);check('hits retained through disk change',all(visible))
    check('line shifts without typing','notes.txt:152 A deck' in hits(capture('04-grown')))
    tap('file-code');capture('05-previous-click');tap('files-hit-1');capture('06-new-hit')
    open_menu();capture('07-editors');tap('files-editor-Zed');capture('08-opened')
    launch=OUT/'launch.json'
    check('new line wins',launch.exists() and json.loads(launch.read_text())[-1]==f'{notes}:152')
    if launch.exists(): launch.rename(OUT/'launch-after-hit.json')
    open_menu();rows=capture('09-reordered')
    check('last used first',next((e['key'] for e in rows if (e.get('key') or '').startswith('files-editor-')),None)=='files-editor-Zed')
    for _ in range(2): event(type='key',name='Escape')
    tap('file-code');capture('10-manual-click');open_menu();tap('files-editor-Zed')
    check('manual line wins',launch.exists() and json.loads(launch.read_text())[-1].startswith(f'{notes}:') and json.loads(launch.read_text())[-1]!=f'{notes}:152')
def literal():
    choose('let ');check('trailing space',hits(capture('11-literal'))==['example.rs:1 let card = 1;'])
def svg():
    choose('viewBox');tap('files-hit-0');check('SVG as text',has(capture('12-svg-source'),'file-code'))
    tap('files-filter-clear');tap('logo.svg');time.sleep(.6);check('SVG as image',has(capture('13-svg-image'),'file-image'))
def cap():
    choose('filler');rows=capture('14-limit');check('bounded',len(hits(rows))==100)
    event(type='wheel',key='files-lines',dy=-10000);time.sleep(.5);capture('15-end')
def outside():
    choose('deck');check('plain folder without build output',hits(capture('16-plain'))==['test.txt:2 A deck'])
    choose('no-match-here');check('no matches',any(e.get('text')=='No matching lines' for e in capture('17-no-match')))
for root,scenarios in [(repo,[work,literal,svg,cap]),(plain,[outside])]:
    sock=D/(root.name+'.sock')
    fixture=json.loads(Path(case['fixture']).read_text().replace('"/work/cards"',json.dumps(str(root))).replace('"/work"',json.dumps(str(root))))
    fixture['walk']=True
    fixture_path=D/(root.name+'.json');fixture_path.write_text(json.dumps(fixture))
    run=sp.Popen(['target/debug/vibest-desktop','--fixture',str(fixture_path),'--theme','light','--size','1320x800','--scale','1','--realtime','--inspect-socket',str(sock)],stdout=open(OUT/(root.name+'.log'),'w'),stderr=sp.STDOUT)
    try:
        time.sleep(3); print(call('hello')[:110]);capture('start-'+root.name)
        for step in case['events'][:3]:
            wait(lambda r:has(r,step['key']));tap(step['key'])
        for fn in scenarios: scenario(fn.__name__,fn)
    finally:
        run.terminate();run.wait(timeout=10)
if os.environ['RUNNER_OS']=='macOS':
    check('real Xcode discovery','com.apple.dt.Xcode' in json.loads((OUT/'installed.json').read_text()))
assert all(checks.values()),checks
