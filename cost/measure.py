"""What the client costs while agents work: every client of binaries.txt sees the same project come to be, then each is
measured in turns while the others stand still."""
import collections, concurrent.futures as cf, json, os, pathlib, re, shutil, signal, subprocess as sp, tempfile, threading, time

ROOT = pathlib.Path(__file__).resolve().parents[1]
OUT = ROOT / 'cost-out'
SHOP = pathlib.Path.home() / 'shop'
NAMES = [line.split()[0] for line in (ROOT / 'cost/binaries.txt').read_text().splitlines() if line.strip()]
TURNS, JOBS = int(os.environ.get('TURNS', 400)), int(os.environ.get('JOBS', 90))
HZ = os.sysconf('SC_CLK_TCK')
PICTURES = pathlib.Path(tempfile.mkdtemp())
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
    """A client without a window, or in a real one of weston, which draws only what changed and logs its frames."""
    def __init__(self, name, window=False):
        self.name, self.window = name + '-window' * window, window
        self.sock, self.frames = '/tmp/cost-%s.sock' % self.name, OUT / (self.name + '-frames.jsonl')
        log = open(OUT / (self.name + '.log'), 'w')
        how = [] if window else ['--realtime', '--scale', '1', '--size', '1560x864', '--theme', 'light']
        env = {'WAYLAND_DISPLAY': str(PICTURES / 'cost'), 'RUNE_FRAME_LOG': str(self.frames)} if window else {}
        self.p = sp.Popen([ROOT / 'cost-bin' / name, '--inspect-socket', self.sock, *how], stdout=log, stderr=log, cwd=SHOP, env={**os.environ, **env})
        for _ in range(100):
            if self.p.poll() is not None or self.inspect('wait', '--idle', '--timeout', '5').returncode == 0: break
            time.sleep(.2)
    def inspect(self, cmd, *args):
        try: return sp.run(['rune', 'inspect', cmd, '--socket', self.sock, *args], capture_output=True, text=True, timeout=40)
        except sp.TimeoutExpired: return sp.CompletedProcess(cmd, 1, '', 'no answer in 40 s')
    def tree(self): return json.loads(self.inspect('tree', '--compact').stdout)['tree']['elements']
    def keys(self): return [e['key'] for e in self.tree() if e.get('key')]
    def rows(self): return [k for k in self.keys() if k.startswith('session-row-')]
    def send(self, *events): return self.inspect('input', '--compact', json.dumps(list(events)))
    def tap(self, key): return self.send({'type': 'tap', 'key': key})
    def snap(self, name):
        shot = self.inspect('snap', str(PICTURES / (name + '.png')))
        if shot.returncode: say('no picture', name, shot.stderr[-200:])
        else: shutil.copy(PICTURES / (name + '.png'), OUT / (name.replace(' ', '-').replace(',', '') + '.png'))
    def drawn(self, start, end):
        """What the window drew between two times."""
        frames = [json.loads(line) for line in self.frames.read_text().splitlines() if line.startswith('{') and line.endswith('}')]
        frames = [f for f in frames if start <= f.get('t', 0) <= end]
        area = lambda f: sum((r[2] - r[0]) * (r[3] - r[1]) for r in f['damage']) if f.get('damage') else None
        parts = [a for a in map(area, frames) if a is not None]
        ms = lambda name: round(sum(f.get(name) or 0 for f in frames) / 1e6)
        return {'frames': len(frames), 'only marks moved': sum(f.get('looped') is not None for f in frames), 'commits': sum(bool(f.get('why')) for f in frames),
                'whole window': dict(collections.Counter(f.get('whole') or 'no reason' for f in frames if not f.get('damage')).most_common(6)),
                'points in a part': sum(parts) // max(1, len(parts)), 'ms': {n: ms(n) for n in ['cpu', 'build_cpu', 'view', 'commit', 'layout', 'text', 'paint', 'apply', 'submit_cpu', 'present_cpu']}}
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
    n, before, then, first = measure.n, client.threads(), time.time(), time.monotonic_ns()
    time.sleep(seconds)
    after, took, last = client.threads(), time.time() - then, time.monotonic_ns()
    sent = measure.n - n
    stop.set(); t.join()
    if recorder: recorder.wait()
    by = {name: used - before.get(name, 0) for name, used in after.items()}
    client.snap('%s-%s' % (client.name, what))
    tree = client.tree()
    got = {'client': client.name, 'what': what, 'seconds': round(took, 1), 'updates': sent, 'cpu': round(sum(by.values()), 2), 'one core %': round(100 * sum(by.values()) / took, 1),
           'main %': round(100 * by['main'] / took, 1), 'threads': {n: round(u, 2) for n, u in sorted(by.items(), key=lambda x: -x[1]) if u > .05},
           'rows': sum(1 for e in tree if (e.get('key') or '').startswith('session-row-')), 'elements': len(tree), 'perf': bool(perf)}
    if client.window: got['drawn'] = client.drawn(first, last)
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
sp.Popen(['weston', '--backend=headless', '--width=1600', '--height=900', '--socket=cost', '--idle-time=0'],
         stdout=open(OUT / 'weston.log', 'w'), stderr=sp.STDOUT, env={**os.environ, 'XDG_RUNTIME_DIR': str(PICTURES)})
time.sleep(3)
clients = [Client(name) for name in NAMES] + [Client(NAMES[-1], window=True)]
time.sleep(3)
for client in clients[2:]:
    if client.p.poll() is not None: say('no window', (OUT / (client.name + '.log')).read_text()[-600:]); clients.remove(client)
for client in clients[:]:
    try: client.show(lead); client.snap(client.name + '-start')
    except (ValueError, KeyError) as why:
        if not client.window: raise
        say('the window does not answer', repr(why)); client.p.terminate(); clients.remove(client)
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
plain = [client for client in clients if not client.window]
for client in plain:
    measure(client, 'profile', 60, 2.12, perf=True)
    client.tap('toggle-sidebar'); time.sleep(1)
    measure(client, 'sidebar hidden, updates', 60, 2.12)
    client.tap('toggle-sidebar'); time.sleep(1)
    client.tap('attention'); time.sleep(1)
    measure(client, 'no chat, updates', 60, 2.12)

# What stands on screen right after a press on another agent.
for client in plain:
    for other in clients: other.p.send_signal(signal.SIGCONT if other is client else signal.SIGSTOP)
    client.show(workers[0])
    for n, session in enumerate([lead, workers[1], lead]):
        row = next((k for k in client.rows() if session in k), None)
        if row: client.tap(row)
        for shot in range(3): client.snap('%s-switch%d-%d' % (client.name, n, shot))
        time.sleep(1.5)
for client in clients: client.p.send_signal(signal.SIGCONT); client.p.terminate()
say('done')
