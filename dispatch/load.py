import json, os, subprocess as sp, time
from pathlib import Path
out=Path(os.environ['OUT'])
os.chdir(Path.home()/'shop')
lead=json.loads((out/'sessions.json').read_text())['data'][0]['sessionId']
def run(*args):
    p=sp.run(['vibest',*args],text=True,capture_output=True,timeout=30)
    if p.returncode: print('failed',args,p.stderr[:190],p.stdout[:150],flush=True)
    return (p.stdout or 'OK') if not p.returncode else ''
def stock():
    for n in range(1,531):
        if not run('send',lead,'Batch %03d packed'%n): break
        if n%50==0: print('batch',n,time.time(),flush=True)
        time.sleep(2.12)
def jobs():
    def ids(): return {s['sessionId'] for s in json.loads(run('ls'))['data']}
    known=ids()
    for n in range(90):
        run('api','session.launch','--runtime','hc','--harness','grok','--prompt','Invoice %03d'%(n+1))
        time.sleep(4)
        active=ids()
        for sid in active-known: run('stop',sid)
        known.update(active)
        if n%10==9: print('jobs',len(known),time.time(),flush=True)
if __name__=='__main__':
    import concurrent.futures
    with concurrent.futures.ThreadPoolExecutor(2) as pool:
        f=pool.submit(stock)
        g=pool.submit(jobs)
        f.result();g.result()
