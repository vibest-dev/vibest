import os, json, re, subprocess as sp, time
from pathlib import Path
D, OUT = Path(os.environ['D']), Path(os.environ['OUT'])
repo, plain = D/'repo', D/'plain'
repo.mkdir(); plain.mkdir()
(plain/'test.txt').write_text('first\nA deck\n')
sp.run(['git','init','-q',str(repo)],check=True)
(repo/'.gitignore').write_text('ignored.txt\n')
(repo/'ignored.txt').write_text('Deck\n')
(repo/'binary').write_bytes(b'\x00Deck\n')
for n in range(3000): (repo/f'f{n:04}.rs').write_text('filler\n')
(repo/'README.md').write_text('# Cards\n\nShuffle the deck\n')
(repo/'notes.txt').write_text(''.join(f'// line {i}\n' for i in range(1,151))+'A deck\nAnother deck\n')
sp.run(['git','add','README.md'],cwd=repo,check=True)
script=Path('crates/client/src/content_search.rs').read_text().split('const SEARCH: &str = r#"')[1].split('"#;')[0]
def search(q):
    started=time.time(); raw=sp.check_output(['sh','-c',script,'search',q,'.'],cwd=repo)
    print(q, len(raw.splitlines()), round((time.time()-started)*1000), 'ms',flush=True)
    return raw.decode()
hits=search('deck'); print(repr(hits)); assert len(hits.splitlines())==3
apps_script=Path('crates/client/src/editors.rs').read_text().split('const APPLICATIONS: &str = r#"')[1].split('"#;')[0]
ids=re.findall('"((?:com|dev)\\.[^"]+)"',Path('crates/state/src/editors.rs').read_text().split('pub struct Editor')[0])
apps=sp.run(['/usr/bin/osascript','-l','JavaScript','-e',apps_script,*ids],capture_output=True,text=True)
print('Launch Services:',apps.stdout,apps.stderr,flush=True)
(OUT/'installed.json').write_text(apps.stdout)
case=json.loads(Path('features/files/scripts/search-contents.json').read_text()); fixture=json.loads(Path(case['fixture']).read_text())
programs=[{'words':['search','deck'],'stdout':hits},{'words':['search','filler'],'stdout':search('filler')},
 {'words':['files','/work/notes.txt'],'stdout':(repo/'notes.txt').read_text()},
 {'words':['/usr/bin/osascript'],'stdout':json.dumps({'com.microsoft.VSCode':'/A/VS Code.app','dev.zed.Zed':'/A/Zed.app','com.apple.dt.Xcode':'/A/Xcode.app'})},
 {'words':['/A/Zed.app/Contents/MacOS/cli','/work/notes.txt:151'],'stdout':''}]
fixture['programs']=programs+case['programs']+fixture.get('programs',[])
fixture_path=D/'files.json';fixture_path.write_text(json.dumps(fixture))
sock=D/'inspect.sock'
def call(action,*args):
    res=sp.run(['rune','inspect',action,'--socket',str(sock),'--compact',*args],capture_output=True,timeout=15)
    if res.returncode: raise RuntimeError(res.stderr.decode()[:500]+res.stdout.decode()[:300])
    return res.stdout
def event(**e):
    print('event',e,flush=True); call('input',json.dumps([e])); time.sleep(.4)
def tap(key): event(type='tap',key=key)
def capture(name):
    tree=json.loads(call('tree'))['tree']; (OUT/(name+'.json')).write_text(json.dumps(tree)); call('snap',str(OUT/(name+'.png')))
    print(name,'warnings',tree.get('warnings'),'keys',[e.get('key') for e in tree['elements'] if (e.get('key') or '').startswith(('files-','file-'))][:30],flush=True)
    return tree['elements']
run=sp.Popen(['target/debug/vibest-desktop','--fixture',str(fixture_path),'--theme','light','--size','1320x800','--scale','1','--realtime','--inspect-socket',str(sock)],stdout=open(OUT/'app.log','w'),stderr=sp.STDOUT)
try:
    time.sleep(2); print(call('hello')[:110]);
    for step in case['events'][:-1]: event(**{k:v for k,v in step.items() if k not in ('t','wait_s')})
    time.sleep(1.1); capture('01-contents');tap('files-hit-0');capture('02-markdown');tap('files-hit-1');capture('03-line-151')
    tap('files-more-actions');capture('04-menu');event(type='move',key='files-open-in');capture('05-editors');tap('files-editor-Zed');capture('06-opened')
    tap('files-more-actions');event(type='move',key='files-open-in');rows=capture('07-reordered')
    for _ in range(2): event(type='key',name='Escape')
    tap('files-filter');event(type='key',name='a',logo=True);event(type='type',text='filler');time.sleep(.5);rows=capture('08-limit')
    r=next(e['rect'] for e in rows if e.get('key')=='files-lines'); event(type='wheel',x=r[0]+60,y=r[1]+60,dy=-10000);time.sleep(1);capture('09-more')
    assert apps.returncode==0 and 'com.apple.dt.Xcode' in json.loads(apps.stdout)
except Exception:
    capture('failure');raise
finally:
    run.terminate();run.wait(timeout=10)
