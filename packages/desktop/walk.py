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
limit = case('project', 'agent-failed')

def walk(name):
    dest = out / name
    dest.mkdir(parents=True, exist_ok=True)
    spec = {'tab':tab, 'agent':refused, 'limit':limit, 'overview':limit}[name]
    fixture = read(spec['fixture'])
    for key in ['answers','after','settings','terminals']:
        fixture[key] = {**(fixture.get(key) or {}), **(spec.get(key) or {})}
    if name in ['limit','overview']:
        fixture['answers'].update(refused['answers'])
        fixture['answers'][f'POST /api/session/{agent}/handoff {env}'] = {'sessionId':agent, 'environmentId':env}
    fixture['settings']['colorMode'] = 'light' if name in ['limit', 'agent'] else 'dark'
    path = run / f'{name}.json'
    path.write_text(json.dumps(fixture))
    sock = run / f'{name}.sock'
    opts = [str(root / 'target/debug/vibest-desktop'), '--fixture', str(path), '--theme', fixture['settings']['colorMode'], '--size', '1280x800', '--inspect-socket', str(sock)]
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
        time.sleep(2)
        print(name, inspect('hello')[:90],flush=True)
        if name=='tab':
            for e in tab['events'][:-1]: do(e)
            assert 'Hand off…' in shot('01-menu')
            tap('tab-menu-handoff')
            tree=shot('02-programs')
            assert 'Not signed in' in tree and 'Not installed' in tree
            do({'type':'key','name':'Escape'})
            assert 'handoff-cancel' not in shot('03-cancel')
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
        assert 'handoff-other' in shot('02-programs')
        tap('handoff-other')
        assert 'Fast' in shot('03-models')
        do({'type':'key','name':'Enter'})
        assert 'question-yes' in shot('04-confirm')
        tap('question-yes')
        result = shot('05-result')
        assert ('The new program did not become ready.' if name=='agent' else 'Handed off') in result
    except Exception:
        try: shot('failed')
        except Exception: pass
        raise
    finally:
        p.terminate()
        p.wait(timeout=10)

failed=False
for name in ['tab','agent','limit','overview']:
    try: walk(name)
    except Exception:
        traceback.print_exc()
        failed=True
sys.exit(failed)
