#!/bin/sh
# A terminal in which "vibest" is the one of this folder.
set -eu
/bin/sh "$(dirname "$0")/prepare.sh"
. "$(dirname "$0")/env.sh"

cd "$trial/shop"
serve > /dev/null
echo "vibest is the one of this folder here. Try: vibest environment ls"
exec /bin/zsh -i
