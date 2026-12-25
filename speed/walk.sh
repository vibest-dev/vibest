#!/bin/bash
# walk.sh <part> …: one part of the measurements. Every part opens the apps itself and closes them.
. /tmp/speed/lib.sh
part=$1; shift
awake; two; shut
# order <round>: the apps of APPS in turns, every other round the other way round.
order() { local all=${APPS:-vibest herdr}; [ $(( $1 % 2 )) = 1 ] || all=$(tr ' ' '\n' <<< "$all" | tail -r | tr '\n' ' '); echo $all; }
case $part in
start) # <rounds>: from opening an app to its picture and to a typed letter, with the terminal it was left with.
  clean; for a in vibest herdr; do typing $a; shut; done
  for n in $(seq "$1"); do for a in $(order $n); do echo "== $a, round $n"; speed start "$(app_of $a)" $K/env $X $Y $WD $HT; shut; done; done;;
typing) # <round>: a letter in a quiet terminal, that terminal scrolled, a letter beside eight that print, what that costs.
  for a in $(order "$1"); do echo "== $a, round $1"; shut; clean; typing $a; shot typing-$a; seen 100 1000
    eight $a; shot busy-$a; rate; seen 100 700; use "eight that print, in view" 20; hide; use "eight that print, hidden" 20; done;;
scroll) # a terminal with 50,000 lines.
  for a in vibest herdr; do echo "== $a"; shut; clean; alone $a python3 -I $K/lines.py 12; sleep 14
    speed scroll "$pid" 700 450 40 3 1 > /dev/null & sleep 4; shot scroll-$a; wait $!; speed scroll "$pid" 700 450 40 5 3; done;;
diff) # <round>: 500 lines of one file, then 200, scrolled; where they stand and what is seen before, half way and at the end.
  for a in $(order "$1"); do echo "== $a, round $1"; shut; clean; preset docs split; [ $a = vibest ] && launch $a --inspect-socket $SOCK || launch $a
    for p in docs small; do project $p; sleep 2; echo "$p:"; [ $p = docs ] && step=12 || step=5
      where() { [ $a = vibest ] && look | grep -E "scroll-view|changes-diff|diff-lines|diff-header|list.*Diff|commit" | cut -c1-140; shot diff-$p-$a-$1; }
      where before; speed scroll "$pid" 1150 600 -$step 5 1 > /dev/null & sleep 6; where end; wait $!; sleep 1; where back
      speed scroll "$pid" 1150 600 -$step 5 3; done; done;;
frames) # <app>: why it draws, from Rune's own log: eight that print; the same while somebody types; one that only works.
  a=$1 log=$K/frames.jsonl; grep -q RUNE_FRAME_LOG $K/env || echo "RUNE_FRAME_LOG=$log" >> $K/env
  part() { local from; from=$(wc -l < $log); "${@:2}"; echo "== $a, $1"; python3 -I $K/frames.py $log "$from" "$(wc -l < $log)"; }
  clean; typing $a; part "typing in a quiet terminal" speed seen "$pid" 30 400
  eight $a; part "eight that print" sleep 10; part "typing beside eight that print" speed seen "$pid" 40 300; tail -n 1 $log
  shut; clean; thinks $a; sleep 8; part "one that works and prints nothing" sleep 8;;
way) # <app>: which part of its way a key waits on; needs a build that notes it. Then the main thread meanwhile.
  a=$1; clean; typing $a; echo "== $a, quiet"; seen 100 400; python3 -I $K/way.py
  eight $a; echo "== $a, beside eight that print"; seen 100 400; python3 -I $K/way.py
  seen 40 400 > /dev/null & sleep 3; sample "$pid" 8 1 -file $K/sample-way.txt > /dev/null 2>&1; wait $!; python3 -I $K/tree.py $K/sample-way.txt 0.01;;
link) # <rounds>: a key beside eight that print, with either clock of the display; needs a build with CV_LINK=1 that notes the key.
  cp $K/env $K/env.as-is
  for n in $(seq "$1"); do for v in as-is cv; do cp $K/env.as-is $K/env; [ $v = as-is ] || echo VIBEST_CV=1 >> $K/env
    shut; clean; typing vibest; eight vibest; echo "== $v, round $n"; seen 100 400; python3 -I $K/way.py; use "eight that print, in view" 15; done; done; cp $K/env.as-is $K/env;;
mark) # <round>: one agent that works and prints nothing, as while it thinks.
  for a in $(order "$1"); do echo "== $a, round $1"; shut; clean; thinks $a; sleep 5; shot mark-$a; speed pictures "$pid" 5
    use "one that works and prints nothing, in view" 20; done;;
rest) # <round>: with one shell that waits.
  for a in $(order "$1"); do echo "== $a, round $1"; shut; clean; alone $a /bin/zsh -i; sleep 10; use "at rest, in view" 20
    hide; use "at rest, hidden" 20; front "$pid"; speed cover 27 & sleep 3; use "at rest, covered" 20; wait $!; done;;
acts) # from a key to the first and to the finished picture; the file and the diff scrolled.
  for a in ${APPS:-vibest herdr}; do echo "== $a"; shut; clean; preset shop split; launch $a; project docs; project shop; key cmd+18; sleep 2; shot file-$a
    speed scroll "$pid" 1150 500 -40 5 3
    project docs; sleep 2; shot diff-$a; speed scroll "$pid" 1150 600 -40 5 3
    k() { echo "key:ctrl+$(digit "$(nth "$1")")"; }
    key cmd+18; sleep 1; key cmd+19; sleep 0.1; shot tab-early-$a; sleep 1.5; shot tab-late-$a; key cmd+18; sleep 1
    echo "with the panel"; speed acts "$pid" 5 "shop+file=$(k shop)" "docs+diff=$(k docs)" "market=$(k market)" "shop+file+again=$(k shop)" tab2=key:cmd+19 tab1=key:cmd+18 fold=key:cmd+11 unfold=key:cmd+11 list=key:cmd+shift+35 list-away=key:53
    echo "panel away and back"; speed acts "$pid" 5 panel-away=key:cmd+shift+11 panel-back=key:cmd+shift+11
    key cmd+shift+11; sleep 1; shot nopanel-$a
    echo "without the panel"; speed acts "$pid" 5 "docs=$(k docs)" "shop=$(k shop)" tab2=key:cmd+19 tab1=key:cmd+18 fold=key:cmd+11 unfold=key:cmd+11
    key cmd+shift+11; done;;
memory) # <vibest|herdr>: after the start, after three projects with eight terminals, a file and a diff, and after ten minutes.
  a=$1; echo "== $a"; clean; typing $a; use "after the start" 5; eight $a; use "with eight that print" 5
  key cmd+shift+11; for n in 1 2 3; do project shop; sleep 2; project docs; sleep 2; project market; sleep 1; done; use "three projects, the file and the diff seen" 5
  key cmd+shift+11; for n in 1 2 3 4 5; do sleep 118; use "$((n * 2)) minutes later" 2; done; shot memory-$a; clean; sleep 20; use "the eight ended" 2;;
sidebar) # 40 more projects, then the sidebar scrolled.
  for n in $(seq 40); do d=$WORK/repos/more-$n; [ -d $d ] || { git init -q -b main $d; slot repos/more-$n vibest project add > /dev/null; }; done; clean
  for a in vibest herdr; do echo "== $a"; shut; preset shop hidden; launch $a; sleep 4; shot sidebar-$a; speed scroll "$pid" 110 500 -2 2 3; done;;
places) # what stands where, for clicks.
  preset shop split; launch vibest --inspect-socket $SOCK; project shop; sleep 2; echo "== vibest"; look | cut -c1-110 | head -n 130; shut
  launch herdr; project shop; sleep 2; echo "== herdr"; speed ax "$pid" | head -n 130;;
profile) # what Vibest does meanwhile: <typing|busy|mark|scroll|file|diff|rest>, and a name of OTHERS.
  a=${2:-vibest}
  case $1 in
    typing) typing $a; speed seen "$pid" 15 400 & ;;
    busy) typing $a; eight $a; speed seen "$pid" 15 500 & ;;
    mark) clean; thinks $a; sleep 5; sleep 1 & ;;
    scroll) clean; alone vibest python3 -I $K/lines.py 12; sleep 14; speed scroll "$pid" 700 450 40 5 1 & ;;
    file) clean; preset shop split; launch vibest; project shop; speed scroll "$pid" 1150 500 -40 5 1 & ;;
    diff) clean; preset docs split; launch vibest; project docs; speed scroll "$pid" 1150 600 -40 5 1 & ;;
    rest) clean; alone vibest /bin/zsh -i; sleep 10; sleep 1 & ;;
  esac
  other=$!; sleep 2.5; sample "$pid" 5 1 -file $K/sample-$1.txt > /dev/null 2>&1; wait $other; python3 -I $K/tree.py $K/sample-$1.txt 0.01;;
*) echo "no such part: $part"; exit 1;;
esac
shut; echo "DONE $part $*"
