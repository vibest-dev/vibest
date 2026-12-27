"""What the client costs while agents work: every client of binaries.txt sees the same project come to be, then each is
measured in turns while the others stand still."""
import concurrent.futures as cf, json, os, pathlib, re, signal, subprocess as sp, threading, time

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUT = ROOT / 'cost-out'
SHOP = pathlib.Path.home() / 'shop'
NAMES = [line.split()[0] for line in (ROOT / 'cost/binaries.txt').read_text().splitlines() if line.strip()]
TURNS, JOBS = int(os.environ.get('TURNS', 400)), int(os.environ.get('JOBS', 90))
HZ = os.sysconf('SC_CLK_TCK')
began = time.time()

def say(*words): print(round(time.time() - began), *words, flush=True)

def vibest(*args):
    try: r = sp.run(['vibest', *args], cwd=SHOP, capture_output=True, text=True, timeout=60)
    except sp.TimeoutExpired: say('no answer', args[:3]); return ''
    if r.returncode: say('failed', args[:4], r.stderr[-300:], r.stdout[-200:])
    return r.stdout

def launch(prompt):
    said = vibest('api', 'session.launch', '--runtime', 'hc', '--harness', 'pi', '--prompt', prompt)
    found = re.search(r'ses_\w+', said)
    if not found: say('no session', prompt, said[:200])
    return found and found[0]

class Client:
    def __init__(self, name):
        self.name, self.sock = name, '/tmp/cost-%s.sock' % name
        log = open(OUT / (name + '.log'), 'w')
        self.p = sp.Popen([ROOT / 'cost-bin' / name, '--realtime', '--scale', '1', '--inspect-socket', self.sock, '--size', '1560x864', '--theme', 'light'],
                          stdout=log, stderr=log, cwd=SHOP, env={**os.environ, 'RUNE_FRAME_LOG': str(OUT / (name + '-frames.jsonl'))})
        for _ in range(100):
            if self.inspect('wait', '--idle', '--timeout', '5').returncode == 0: break
            time.sleep(.2)
    def inspect(self, cmd, *args): return sp.run(['rune', 'inspect', cmd, '--socket', self.sock, *args], capture_output=True, text=True, timeout=40)
    def tree(self): return json.loads(self.inspect('tree', '--compact').stdout)['tree']['elements']
    def keys(self): return [e['key'] for e in self.tree() if e.get('key')]
    def rows(self): return [k for k in self.keys() if k.startswith('session-row-')]
    def send(self, *events): return self.inspect('input', '--compact', json.dumps(list(events)))
    def tap(self, key): return self.send({'type': 'tap', 'key': key})
    def snap(self, name): self.inspect('snap', str(OUT / (name + '.png')))
    def show(self, session):
        for key in self.rows():
            if session in key: self.tap(key)
        time.sleep(1)
        for key in self.keys():
            if key.startswith('pane-chat-') and session in key: self.tap(key)
        time.sleep(1)
    def threads(self):
        used = {}
        for task in pathlib.Path('/proc/%d/task' % self.p.pid).iterdir():
            try: name, stat = (task / 'comm').read_text().strip(), (task / 'stat').read_text().rsplit(')', 1)[1].split()
            except FileNotFoundError: continue
            name = 'main' if task.name == str(self.p.pid) else re.sub(r'[-:]?\d+$', '', name)
            used[name] = used.get(name, 0) + (int(stat[11]) + int(stat[12])) / HZ
        return used

results = []
def measure(client, what, seconds, gap=0, perf=False):
    for other in clients: other.p.send_signal(signal.SIGCONT if other is client else signal.SIGSTOP)
    time.sleep(6)
    stop = threading.Event()
    def updates():
        due = time.time()
        while gap:
            due += gap
            if stop.wait(max(0, due - time.time())): return
            measure.n += 1
            vibest('send', lead, 'Crate %04d packed' % measure.n)
    t = threading.Thread(target=updates); t.start()
    time.sleep(5)
    recorder = perf and sp.Popen(['sudo', 'perf', 'record', '-e', 'cpu-clock', '-F', '997', '-g', '-o', '/tmp/%s.data' % client.name, '-p', str(client.p.pid), '--', 'sleep', str(seconds)], stdout=sp.DEVNULL, stderr=sp.DEVNULL)
    n, before, then = measure.n, client.threads(), time.time()
    time.sleep(seconds)
    after, took = client.threads(), time.time() - then
    sent = measure.n - n
    stop.set(); t.join()
    if recorder: recorder.wait()
    by = {name: used - before.get(name, 0) for name, used in after.items()}
    client.snap('%s-%s' % (client.name, what))
    tree = client.tree()
    got = {'client': client.name, 'what': what, 'seconds': round(took, 1), 'updates': sent, 'cpu': round(sum(by.values()), 2), 'one core %': round(100 * sum(by.values()) / took, 1),
           'main %': round(100 * by['main'] / took, 1), 'threads': {n: round(u, 2) for n, u in sorted(by.items(), key=lambda x: -x[1]) if u > .05},
           'rows': sum(1 for e in tree if (e.get('key') or '').startswith('session-row-')), 'elements': len(tree), 'perf': bool(perf)}
    results.append(got)
    (OUT / 'results.jsonl').write_text(''.join(json.dumps(r) + '\n' for r in results))
    say(json.dumps(got))
measure.n = 0

def job(n):
    session = launch('Invoice %03d' % n)
    if session: time.sleep(3); vibest('stop', session)

lead = launch('Dispatch notes')
workers = [launch(name + ' cutoff') for name in ['Labels', 'Sacks', 'Train', 'Road', 'Ferry']]
time.sleep(6)
clients = [Client(name) for name in NAMES]
for client in clients: client.show(lead); client.snap(client.name + '-start')
say('clients', [len(c.rows()) for c in clients])
def turns():
    for n in range(1, TURNS + 1): vibest('send', lead, 'Batch %03d packed' % n); time.sleep(.5)
with cf.ThreadPoolExecutor(5) as pool:
    said = pool.submit(turns)
    list(pool.map(job, range(1, JOBS + 1)))
    say('jobs', [len(c.rows()) for c in clients])
    said.result()
say('turns')
time.sleep(8)

for client in clients: measure(client, 'nobody works', 60)
for session in workers: vibest('send', session, 'Keep the van waiting')
time.sleep(10)
for client in clients: measure(client, 'five work', 60)
for _ in range(2):
    for client in clients: measure(client, 'five work and updates', 120, 2.12)
for client in clients:
    measure(client, 'profile', 60, 2.12, perf=True)
    client.tap('toggle-sidebar'); time.sleep(1)
    measure(client, 'sidebar hidden, updates', 60, 2.12)
    client.tap('toggle-sidebar'); time.sleep(1)
    client.tap('attention'); time.sleep(1)
    measure(client, 'no chat, updates', 60, 2.12)
    measure(client, 'no chat, five work', 60)

# What stands on screen right after a press on another agent.
for client in clients:
    for other in clients: other.p.send_signal(signal.SIGCONT if other is client else signal.SIGSTOP)
    client.show(workers[0])
    for n, session in enumerate([lead, workers[1], lead]):
        row = next((k for k in client.rows() if session in k), None)
        if row: client.tap(row)
        for shot in range(3): client.snap('%s-switch%d-%d' % (client.name, n, shot))
        time.sleep(1.5)
for client in clients: client.p.send_signal(signal.SIGCONT); client.p.terminate()
say('done')
