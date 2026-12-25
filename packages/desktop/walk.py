import json, os, subprocess as sp, sys, time, traceback
from pathlib import Path

root = Path.cwd()
out = root / 'walk-out'
run = Path(os.environ['RUNNER_TEMP']) / 'handoff'
run.mkdir(exist_ok=True)
read = lambda p: json.loads(Path(p).read_text())
case = lambda feature, name: read(f'features/{feature}/scripts/{name}.json')
env = '00000000-0000-4000-8000-000000000001'
agent = 'ses_000000000015FixtureFixture'
refused = case('panes', 'handoff-refused')
tab = case('panes', 'handoff')
move = case('panes', 'handoff-root')
limit = case('project', 'agent-failed')

def walk(name):
    dest = out / name
    dest.mkdir(parents=True, exist_ok=True)
    spec = {'tab':tab, 'agent':refused, 'limit':limit, 'overview':limit, 'root':move}[name]
    fixture = read(spec['fixture'])
    for key in ['answers','after','settings','terminals']:
        fixture[key] = {**(fixture.get(key) or {}), **(spec.get(key) or {})}
    if name=='root':
        programs = fixture['answers'][f'GET /api/harness {env}']['data']
        programs.append({**programs[0], 'harnessId':'pi', 'binary':'pi'})
        fixture['answers'][f'GET /api/harness/pi/model {env}'] = {'data':[], 'cursor':{}}
    if name in ['limit','overview']:
        fixture['answers'].update(refused['answers'])
        fixture['answers'][f'POST /api/session/{agent}/handoff {env}'] = {'sessionId':agent, 'environmentId':env, 'message':'The next turn will use Fast.'}
    fixture['settings']['colorMode'] = 'light' if name in ['limit', 'agent'] else 'dark'
    path = run / f'{name}.json'
    path.write_text(json.dumps(fixture))
    sock = run / f'{name}.sock'
    opts = [str(root / 'target/debug/vibest-desktop'), '--fixture', str(path), '--theme', fixture['settings']['colorMode'], '--size', '1280x800', '--inspect-socket', str(sock)]
    opts.append('--realtime')
    p = sp.Popen(opts, cwd=dest, env={**os.environ, 'VIBEST_HOME':str(run/'home'), 'HC_SOCKET':str(run/'hc.sock')})
    def inspect(action,*args):
        r = sp.run(['rune','inspect',action,'--socket',str(sock),'--compact',*args], capture_output=True, timeout=20)
        if r.returncode: raise RuntimeError(r.stderr.decode()[:500] + r.stdout.decode()[:500])
        return r.stdout
    def shot(step):
        time.sleep(.25)
        t = json.loads(inspect('tree'))['tree']
        (dest / (step+'.json')).write_text(json.dumps(t))
        inspect('snap',str(dest/(step+'.png')))
        keys = [e.get('key') for e in t.get('elements',[]) if e.get('focused') or (e.get('key') or '').startswith(('recover-', 'handoff-', 'question-', 'choices-'))]
        print(name,step,keys,flush=True)
        return json.dumps(t,ensure_ascii=False)
    def do(e):
        inspect('input',json.dumps([{k:v for k,v in e.items() if k!='t'}]))
        time.sleep(.35)
    def tap(key):do({'type':'tap','key':key})
    try:
        for _ in range(80):
            if sock.exists() or p.poll() is not None: break
            time.sleep(.25)
        time.sleep(1)
        print(name, inspect('hello')[:90],flush=True)
        if name=='root':
            for e in move['events'][:-2]: do(e)
            tap('handoff-pi')
            tree=shot('01-same-program')
            assert 'will continue in the same folder' in tree and 'old program does not come back' in tree
            tap('question-no')
            for e in move['events'][2:-1]: do(e)
            tree=shot('02-confirm-root')
            assert 'question-yes' in tree and 'cut off the current turn' in tree
            assert 'starts a new conversation' in tree and 'It does not get the earlier messages.' in tree
            assert 'The program that runs now is stopped first.' in tree and 'old program does not come back' in tree
            tap('question-yes')
            tree=shot('03-starting')
            assert 'other is starting in entry' in tree and 'The project chose the fast model.' in tree
            return
        if name=='tab':
            for e in tab['events'][:2]: do(e)
            assert 'Hand off…' in shot('01-menu')
            tap('tab-menu-handoff')
            tree=shot('02-programs')
            assert 'Not signed in' in tree and 'Not installed' in tree
            tap('handoff-broken')
            tree=shot('03-could-not-list')
            assert "Couldn't load models" in tree and "Couldn't check account" in tree and 'Usage limit reached' in tree
            assert '2027-01-01T' not in tree
            do({'type':'key','name':'Escape'})
            assert 'handoff-cancel' not in shot('04-cancel')
            return
        if name=='agent':
            for e in refused['events'][:4]: do(e)
            assert 'Hand off…' in shot('01-menu')
            tap('tab-menu-handoff')
        else:
            do(limit['events'][0])
            if name=='limit': do(limit['events'][1])
            assert 'Usage limit · Resets' in shot('01-failed')
            tap('recover-'+env+':'+agent)
        tree=shot('02-programs')
        assert 'handoff-other' in tree and 'peek-back' not in tree
        tap('handoff-other')
        assert 'Fast' in shot('03-models')
        if name=='agent':
            tap('choices-option-back')
            assert 'handoff-other' in shot('03a-back')
            tap('handoff-other')
            assert 'Fast' in shot('03b-models-again')
        do({'type':'key','name':'Enter'})
        tree = shot('04-confirm')
        assert 'question-yes' in tree and 'will continue in the same folder' in tree
        assert 'old program does not come back' not in tree
        tap('question-yes')
        result = shot('05-result')
        assert 'peek-back' not in result
        if name=='agent':
            assert "Couldn't hand off Reviewer" in result and 'The new program did not become ready.' in result
        else:
            assert 'Handed off' in result and 'The next turn will use Fast.' in result
            assert ('agent-'+env+':'+agent if name=='limit' else 'Helper A stopped with an error') in result
    except Exception:
        try: shot('failed')
        except Exception: pass
        raise
    finally:
        p.terminate()
        p.wait(timeout=10)

failed=False
for name in ['tab','agent','root','limit','overview']:
    try: walk(name)
    except Exception:
        traceback.print_exc()
        failed=True
sys.exit(failed)
