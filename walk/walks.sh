# What is walked in the account that owner.ts makes: bash walks.sh <Vibest.app> <world.json>
cd "$(dirname "$0")"
fault=0
# The client that a person had before, then the one of walk/ref with the state that it left.
EARLIER=cae2ac41f THEMES=dark STEPS=steps-from-cae2ac41f.json OUT=out/from-cae2ac41f python3 -u walk.py "$1" "$2" || fault=1
THEMES="dark light" STEPS=steps-new.json OUT=out/new python3 -u walk.py "$1" "$2" || fault=1
EARLIER=19507fed5 THEMES=light STEPS=steps-from-19507fed5.json OUT=out/from-19507fed5 python3 -u walk.py "$1" "$2" || fault=1
exit $fault
