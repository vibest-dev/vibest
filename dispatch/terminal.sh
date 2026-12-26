set -eu
cd "$HOME/shop"
export SID=$(jq -r '.data[0].sessionId' "$OUT/sessions.json")
export GIT_PAGER=cat
script -qec 'time -p vibest ls --stopped > "$OUT/full.json"; jq -r ".data | group_by(.state)[] | [.[0].state,length] | @tsv" "$OUT/full.json"; time -p vibest ls > "$OUT/live.json"; jq -r ".data[]|[.title,.state,.execution.outcome]|@tsv" "$OUT/live.json"; time -p vibest result "$SID" | tail -c 620' "$OUT/$1.txt"
python3 - <<'PY' >> "$OUT/$1.txt"
import os, subprocess as sp, json, time
args=['vibest','api','experimental.session.transcript','--session-id',os.environ['SID']]
ids=set(); before=[]
for n in range(40):
    start=time.monotonic();r=sp.run(args+before,text=True,capture_output=True,timeout=25)
    if r.returncode: print(r.stderr[:280]);break
    page=json.loads(r.stdout); ms=round(1000*(time.monotonic()-start))
    print('page',n+1,ms,'ms',len(page['messages']),'messages',len(page.get('waiting',[])),'waiting')
    ids.update(m['id'] for m in page['messages'])
    if not page['cursor']['before']:break
    before=['--before',page['cursor']['before']]
print('distinct',len(ids))
PY
