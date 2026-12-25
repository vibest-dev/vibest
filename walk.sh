set -euo pipefail
export D="$RUNNER_TEMP/i663" CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0 CARGO_BUILD_JOBS=4
export VIBEST_HOME="$D/home" HC_SOCKET="$D/hc.sock" PATH="$HOME/i663-cli/debug:$PATH"
mkdir -p "$D" walk-out
export OUT="$PWD/walk-out"
cd packages/desktop
export ZIG_GLOBAL_CACHE_DIR=$PWD/target/zig
rustup toolchain install 1.100.1 --profile minimal --component clippy,rustfmt
bash scripts/rune.sh
cat > "$D/see.py" <<'PY'
import json,os,sys,time,threading,subprocess as sp
from pathlib import Path
D=Path(os.environ['D']); stage,theme,name=sys.argv[1:4]; C=Path(os.environ['OUT'])/stage/theme; C.mkdir(parents=True,exist_ok=True)
P=C/name; sock=D/'inspect.sock'; sock.unlink(missing_ok=True)
read=lambda path: json.loads(Path(path).read_text())
spec={
 'split':'panes/scripts/split','vertical':'panes/scripts/split-down', 'zoom':'../apps/desktop/scripts/zoom-150',
 'pull':'pulls/scripts/pull','form':'hub/scripts/attention-form', 'changes':'changes/scripts/groups',
 'look':'settings/scripts/look','plain':'settings/scripts/look','auto':'settings/scripts/look','tabs':'panes/scripts/split',
 'opening':'settings/scripts/look','programs':'panes/scripts/start-without-a-program',
 'form-scroll':'hub/scripts/attention-form','radio':'settings/scripts/look'}[name]
s=read('features/'+spec+'.json'); f=read(s['fixture']); events=s['events']; options=[]
if name=='opening':
 events=[]
 f['attention']=[];f['issues']={}
 for k in ['projects','sessions','statuses']: f['steps'][2]['lists'][k]=[]
if name=='programs':
 rows=s['answers']['GET /api/harness 00000000-0000-4000-8000-000000000001']['data']
 for program in ['antigravity','grok','opencode']: rows.append({**rows[0],'harnessId':program,'binary':program})
 events=events+[{'type':'type','text':'Read the README and tell me what to do first.'}]
if name=='form-scroll': events=events[:1]+[{'type':'wheel','x':850,'y':480,'dy':-550}]
if name=='tabs': events=events[:1]
if name=='changes': events=events[:3]
if name=='radio': events=[]; options=['--scene','chat-asks-question']
if name in ('plain','look','auto'): events=[{'type':'tap','key':{'plain':'attention','look':'settings','auto':'automation'}[name]}]
for key in ['answers','after','settings','terminals']: f[key]={**(f.get(key) or {}),**(s.get(key) or {})}
for key in ['core','programs']:
 if s.get(key): f[key]=s[key]+(f.get(key) or [])
f['settings']['colorMode']=theme
fixture=D/'case.json'; fixture.write_text(json.dumps(f))
cmd=[str(D/stage),'--fixture',str(fixture),'--theme',theme,'--size','1200x760','--scale','1','--realtime','--inspect-socket',str(sock)]+options
log=open(str(P)+'.log','w'); run=sp.Popen(cmd,stdout=log,stderr=log,cwd=C)
def inspect(action,*args):
 res=sp.run(['rune','inspect',action,'--socket',str(sock),'--compact',*args],stdout=sp.PIPE,stderr=sp.PIPE,timeout=15)
 if res.returncode: raise RuntimeError(res.stderr.decode()[:400]+res.stdout.decode()[:300])
 return res.stdout
frames=[]; stop=threading.Event(); capture_err=[]
def record():
 try:
  while not stop.is_set():
   frame=str(P)+f'-{len(frames):04}.png';inspect('snap',frame); frames.append(frame);stop.wait(.15)
 except Exception as e: capture_err.append(e)
thread=threading.Thread(target=record)
try:
 time.sleep(1.8)
 hello=inspect('hello'); print(name,theme,stage,hello[:75],flush=True)
 thread.start();time.sleep(.35)
 for e in events:
  if 'menu' in e: e={'type':'tap','key':'toggle-panel'}
  event={k:v for k,v in e.items() if k not in ('t','wait_s')}
  inspect('input',json.dumps([event]));time.sleep(.45)
 time.sleep(.6);stop.set();thread.join()
 if capture_err: raise capture_err[0]
 tree=json.loads(inspect('tree')); tree=tree.get('tree',tree);Path(str(P)+'.json').write_text(json.dumps(tree))
 inspect('snap',str(P)+'.png');print(len(frames),'frames, keys',list(tree)[:6],flush=True)
finally:
 stop.set();run.terminate();run.wait(timeout=8);sock.unlink(missing_ok=True);log.close()

PY
cat > "$D/checks" <<'SH'
set -eu
set -- -p vibest-client -p vibest-ui -p vibest-feature-hub -p vibest-feature-panes -p vibest-feature-project -p vibest-feature-pulls -p vibest-feature-settings -p vibest-feature-sidebar
cargo fmt --all --check
cargo clippy --locked --all-targets --no-deps "$@" -- -D warnings > "$OUT/clippy.log" 2>&1
cargo test --locked --no-fail-fast "$@" > "$OUT/test.log" 2>&1

SH
cat > "$D/video" <<'SH'
#!/bin/bash
set -eu
cd "$OUT/$1/$2"
ffmpeg -hide_banner -loglevel error -nostdin -framerate 4 -i "$3-%04d.png" -vf 'fps=12,format=yuv420p' -c:v libx264 -threads 2 -preset veryfast -crf 18 "$3.mp4"

SH
if [ "$1" = first ]; then
command -v ffmpeg || brew install ffmpeg
base=5447d71093015fb700b59efc8dd1baed8f4a8237
changed=$(git diff --relative --name-only "$base" HEAD -- .)
git restore --source="$base" --worktree -- $changed
cargo build --locked -p vibest-desktop
cp target/debug/vibest-desktop "$D/before"
git restore --source=HEAD --worktree -- $changed
cargo build --locked -p vibest-desktop
cp target/debug/vibest-desktop "$D/after"
cargo build --locked --manifest-path "$HOME"/.cargo/git/checkouts/rune-*/591bc51/Cargo.toml --target-dir "$HOME/i663-cli" -p rune-cli
python3 "$D/see.py" before light split
bash "$D/video" before light split
exit 0
fi
fail=0
for stage in before after; do
 for name in split vertical zoom tabs pull changes opening programs form form-scroll plain look auto radio; do
  for theme in light dark; do
    if [ "$stage/$theme/$name" = before/light/split ]; then continue; fi
    if python3 "$D/see.py" "$stage" "$theme" "$name"; then
      bash "$D/video" "$stage" "$theme" "$name" || fail=1
    else
      fail=1
      tail -12 "$OUT/$stage/$theme/$name.log" || true
    fi
  done
 done
done
bash "$D/checks" || fail=1
bash scripts/play.sh apps/desktop/scripts/zoom-150.json features/panes/scripts/{start-without-a-program,start-harness,split,split-down,chat-in-a-split}.json features/pulls/scripts/{pull,pull-reviews}.json features/settings/scripts/{look,look-in-a-narrow-window}.json features/hub/scripts/{attention-form,attention-form-sent,attention-form-filled,attention-to-its-session}.json > "$OUT/scripts.log" 2>&1 || fail=1
cp -R captures "$OUT/scripts"
exit $fail
