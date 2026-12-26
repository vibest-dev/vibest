import json, os, pty, re, select, sqlite3, subprocess, termios, time
from pathlib import Path

out = Path(os.environ['OUT'])
db = sqlite3.connect(f'file:{Path.home()}/.vibest/vibest.db?mode=ro', uri=True)
db.row_factory = sqlite3.Row
clock = lambda: time.time_ns() // 1_000_000
term = (out / 'desk.pty').open('wb', buffering=0)
keys = (out / 'keys.jsonl').open('w', buffering=1)

def vibest(*args):
    return subprocess.check_output(['vibest', *args], text=True, timeout=25)

def rows(query, *args):
    return [dict(r) for r in db.execute(query,args)]

def requests(start):
    log = out / 'requests.jsonl'
    return [r for r in map(json.loads,log.read_text().splitlines()) if r['at'] >= start] if log.exists() else []

def pause(seconds):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if select.select([desk], [], [], max(0,end-time.monotonic()))[0]:
            chunk = os.read(desk,65536)
            if not chunk: raise EOFError('Desk closed')
            term.write(chunk)

def until(label, seen, seconds=40):
    start = time.monotonic()
    while not seen():
        if time.monotonic()-start > seconds: raise TimeoutError(label)
        pause(0.05)

def press(data):
    keys.write(json.dumps({'at':clock(),'input':data})+'\n')
    os.write(desk,data.encode())

def ready(session):
    return rows("select id from execution where session_id=? and outcome='completed'",session)

def screen(session,label):
    view = vibest('read',session,'--lines','140')
    (out / f'{label}.txt').write_text(view)
    return view

def save():
    for name,query in [('turns','select * from execution order by allocated_at'),('inbox','select * from inbox order by enqueued_at'),('events',"select position,created,type,data from event where type like 'session.inbox.%' or type like 'session.execution.%' order by position")]:
        data = rows(query)
        if name == 'events':
            for e in data: e['data'] = json.loads(e['data'])
        (out / f'{name}.json').write_text(json.dumps(data,indent=2))

def walk():
    until('desk session',lambda:rows('select id from session'))
    worker = rows('select id from session')[0]['id']
    until('first answer at the desk',lambda:ready(worker),90)
    print(vibest('--detach','--runtime','hc','--harness','claude','--agent','general','--','Handle pickup times'))
    sender = rows('select id from session where id<>?',worker)[0]['id']
    until('first answer from the helper',lambda:ready(sender),90)
    sessions = json.loads(vibest('ls'))['data']
    refs = [json.dumps({k:s[k] for k in ['sessionId','environmentId']}) for s in sessions]
    print(vibest('session','link',*refs))
    (out/'people.json').write_text(json.dumps({'worker':worker,'sender':sender}))
    seen = set()
    for n in range(1,11):
        order = f'{n:02}'
        start = clock()
        print('Order',order,start)
        vibest('send',worker,'--',f'Check stock for order {order}')
        until('working',lambda:any(r.get('work')==order for r in requests(start)))
        pause(1)
        screen(worker,order+'-working')
        vibest('send',sender,'--',f'Notify {worker} about order {order}')
        message = f'Pickup at six for order {order}'
        def inbox():
            return rows('select * from inbox where recipient_session_id=? and sender_session_id=? and instr(text,?)>0',worker,sender,message)
        until('helper sent pickup time',inbox)
        esc = clock()
        press('\x1b')
        pause(8)
        view = screen(worker,order+'-waiting')
        typed = clock()
        press(f'Thanks for checking order {order}')
        pause(0.35)
        press('\r')
        until('follow-up',lambda:rows("select id from execution where session_id=? and reply like ? and outcome='completed'",worker,'%All done with order '+order+'%'))
        pause(2)
        view += '\n'+screen(worker,order+'-after')
        ids = set(re.findall(r'vibest: you have new messages \[([a-z0-9]{6})\]',view))
        turns = rows('select id,typed,outcome,reply from execution where session_id=? and allocated_at>=? order by id',worker,start)
        batch = requests(start)
        summary = dict(order=order,start=start,queued=inbox()[0]['enqueued_at'],esc=esc,typed=typed,terminal=sorted(ids-seen),model=[r['wakes'] for r in batch if r['wakes']],empty=sum(bool(r['wakes'] and not r['notes']) for r in batch),received=[r['at'] for r in batch if order in r['notes']],delivery=[r['status'] for r in inbox()],turns=[(t['id'],t['outcome']) for t in turns])
        seen.update(ids)
        print(summary)
        with (out/'orders.jsonl').open('a') as report: print(json.dumps(summary),file=report)
        save()

pid,desk = pty.fork()
if not pid:
    termios.tcsetwinsize(0,(48,140))
    os.execlp('vibest','vibest','--harness','claude','--agent','general','--','Manage the plant orders')
try:
    walk()
finally:
    save()
    for s in rows('select id from session'):
        try: screen(s['id'],s['id'])
        except subprocess.SubprocessError: pass
    for s in rows("select id from session where not exists (select 1 from inbox where recipient_session_id=session.id and status in ('pending','delivering'))"):
        subprocess.run(['vibest','archive',s['id']],timeout=25)
