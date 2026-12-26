import os, subprocess as sp, time
from pathlib import Path
out=Path(os.environ['OUT'])
def tm(*args): return sp.check_output(['tmux','-u','-L',out.name,*args],text=True)
def view(): return tm('capture-pane','-p','-t','books').rstrip()
now=time.monotonic
log=open(out/'clock.txt','w')
start=now()
def note(s): print(round(now()-start,3),s,file=log,flush=True)
def send(s):
    if s: tm('send-keys','-t','books','-l',s); time.sleep(.18)
    note('ENTER '+s); tm('send-keys','-t','books','Enter')
tm('new-session','-d','-x','100','-y','34','-s','books','bash --noprofile --norc')
time.sleep(.3)
send('vibest')
last=''; seen=set(); ready=None; sent=None
while now()-start<85:
    screen=view()
    if last!=screen:
        last=screen; note('screen: '+' | '.join(s.strip() for s in screen.splitlines() if s.strip())[-210:])
        (out/'last.txt').write_text(screen)
    if 'Forbidden:' in screen: raise SystemExit('Stopped at a refusal')
    if not sent:
        if screen.endswith(('[Y/n]:','[Y/n]','Choose [1]:','Choose [1]')) and screen not in seen:
            seen.add(screen); (out/f'question{len(seen)}.txt').write_text(screen); send('')
        elif 'bookshop' in screen and ('local' in screen.lower() or '│' in screen or '─' in screen) and 'Choose [1]:' not in screen:
            if not ready: ready=now(); (out/'opened.txt').write_text(screen)
            if now()-ready>2:
                send(os.environ['QUESTION']); sent=now()
    elif 'Bookshop summary:' in screen:
        time.sleep(.8); (out/'reply.txt').write_text(view()); break
    elif now()-sent>32: break
    time.sleep(.09)
