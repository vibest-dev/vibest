import os, re, subprocess, time
from pathlib import Path
out=Path(os.environ['OUT'])/'help'
out.mkdir(exist_ok=True)

def help_page(path):
    f=out/('-'.join(path)+'.txt')
    cmd='stty cols 96 rows 32; vibest '+' '.join(path[1:])+' --help'
    t=time.monotonic()
    p=subprocess.run(['script','-qec',cmd,str(f)],stdout=subprocess.PIPE,timeout=6,text=True)
    print(f.stem,p.returncode,round(1000*(time.monotonic()-t)))
    if p.returncode or len(path)>4: return
    group=False
    for line in p.stdout.splitlines():
        if line and not line.startswith(' '): group=line.endswith('Commands:')
        if group and (m:=re.match(r'^  ([a-z][a-z0-9-]*)  +',line)):
            sub=m.group(1)
            if sub not in ('help','rex') and sub not in path: help_page(path+[sub])

help_page(['vibest'])
