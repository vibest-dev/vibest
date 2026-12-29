#!/bin/sh
# Install vibest: curl -fsSL https://github.com/vibest-dev/vibest/releases/download/v<version>/install.sh | sh
# The newest stable release; with --beta (sh -s -- --beta), the newest release of either channel, beta or stable.
#
# Each version unpacks into its own directory, ~/.local/share/vibest/versions/<version>/ (bin/vibest entrypoint paired
# with libexec/vibestd, which extracts harness plugins and skills into ~/.vibest/cache/assets/<version>-<hash>/
# on vibestd startup), and ~/.local/bin/vibest links to the newest. A running vibestd and its sessions keep the version
# they started from; the one before the newest and any a running process still uses are kept, older ones are removed.
# Nothing outside these paths is written.
set -eu

channel=stable
from=""
root=$HOME/.local
releases=""
while [ $# -gt 0 ]; do
  case "$1" in
    --beta) channel=beta ;;
    --from) from=${2:?}; shift ;;
    --root) root=${2:?}; shift ;;
    --releases) releases=${2:?}; shift ;;
    *) echo "vibest: unknown option $1" >&2; exit 1 ;;
  esac
  shift
done

# The newest of the release versions on stdin (x.y.z and x.y.z-beta.n; a release sorts after its betas).
newest() {
  sed -n -e 's/^\([0-9][0-9]*\)\.\([0-9][0-9]*\)\.\([0-9][0-9]*\)$/\1 \2 \3 1 0 &/p' \
    -e 's/^\([0-9][0-9]*\)\.\([0-9][0-9]*\)\.\([0-9][0-9]*\)-beta\.\([0-9][0-9]*\)$/\1 \2 \3 0 \4 &/p' \
    | sort -n -k1,1 -k2,2 -k3,3 -k4,4 -k5,5 | tail -n 1 | cut -d' ' -f6
}

case "$(uname -s)" in
  Darwin) os=darwin ;;
  Linux) os=linux ;;
  *) echo "vibest: no build for $(uname -s) $(uname -m)" >&2; exit 1 ;;
esac

case "$(uname -m)" in
  arm64|aarch64) cpu=arm64 ;;
  x86_64|amd64)
    if [ "$os" = "darwin" ] && [ "$(sysctl -n sysctl.proc_translated 2>/dev/null || echo 0)" = "1" ]; then
      cpu=arm64
    else
      cpu=x64
    fi
    ;;
  *) echo "vibest: no build for $(uname -s) $(uname -m)" >&2; exit 1 ;;
esac

abi=""
if [ "$os" = "linux" ]; then
  if [ -f /etc/alpine-release ] || ldd --version 2>&1 | grep -qi musl; then
    abi="-musl"
  fi
fi

target="${os}-${cpu}${abi}"

if [ -n "$from" ]; then
  url=file://$(cd "$from" && pwd | sed 's/%/%25/g; s/ /%20/g; s/#/%23/g; s/?/%3F/g')
else
  source=${releases:-https://github.com/vibest-dev/vibest/releases}
  source=${source%/}
  if [ "$channel" = stable ]; then
    # GitHub's Latest release is the newest stable: betas are prereleases.
    release=$(curl -fsSL "$source/latest/download/version" 2>/dev/null | grep -x '[0-9][0-9]*\.[0-9][0-9]*\.[0-9][0-9]*' || true)
    if [ -z "$release" ]; then
      echo "vibest: there is no stable release yet ($source/latest/download/version names none); for the newest beta, run this install.sh again with sh -s -- --beta instead of sh" >&2
      exit 1
    fi
  else
    release=$(curl -fsSL "$source.atom" | grep -o '/releases/tag/v[^"<[:space:]]*' | sed 's#.*/tag/v##' | newest)
    if [ -z "$release" ]; then echo "vibest: $source.atom lists no release" >&2; exit 1; fi
  fi
  url=$source/download/v$release
fi
share=$root/share/vibest
bin=$root/bin


archive=vibest-$target.tar.gz
if ! sums=$(curl -fsSL "$url/SHA256SUMS"); then
  echo "vibest: $url/SHA256SUMS could not be read, so $archive cannot be checked; nothing was installed" >&2
  exit 1
fi
expected=$(printf '%s\n' "$sums" | awk -v f="$archive" '$2 == f || $2 == "*" f { print tolower($1); exit }')
if [ -z "$expected" ]; then
  echo "vibest: $url/SHA256SUMS lists no SHA-256 for $archive, so it cannot be checked; nothing was installed" >&2
  exit 1
fi

mkdir -p "$share/versions" "$bin"
work=$(mktemp -d "$share/versions/.download.$$-XXXXXX")
trap 'rm -rf "$work"; rm -f "$bin/.vibest.new"' EXIT
curl -fsSL "$url/$archive" -o "$work/$archive"
if command -v sha256sum >/dev/null 2>&1; then
  actual=$(sha256sum "$work/$archive" | cut -d' ' -f1)
else
  actual=$(shasum -a 256 "$work/$archive" | cut -d' ' -f1)
fi
if [ "$actual" != "$expected" ]; then
  echo "vibest: checksum mismatch for $archive: SHA256SUMS lists $expected, the download is $actual; nothing was installed" >&2
  exit 1
fi
tmp=$work/unpacked
mkdir "$tmp"
tar -xzf "$work/$archive" -C "$tmp"
version=$("$tmp/bin/vibest" --version | sed 's/^vibest v//')
case "$version" in ''|*/*|.*) echo "vibest: the downloaded binary reports no version" >&2; exit 1 ;; esac
# vibestd refuses an argument with its usage line and exit status 2 once it has started; anything else means it cannot
# start here (a musl loader missing libstdc++, say), so nothing is installed.
started=0
said=$("$tmp/libexec/vibestd" --version 2>&1) || started=$?
if [ "$started" != 2 ]; then
  first=$(printf '%s\n' "$said" | sed -n '1p')
  if [ -z "$first" ]; then first="exit status $started"; fi
  needs=""
  if [ "$abi" = "-musl" ]; then needs="; on musl it needs libstdc++ and libgcc (on Alpine: apk add libstdc++ libgcc)"; fi
  echo "vibest: vibestd cannot start on this system ($first)$needs. Nothing was installed" >&2
  exit 1
fi

dir="$share/versions/$version"
# A version directory is never changed once it exists; one that differs from this download (files missing or changed;
# files a harness added are fine) is refused, so nothing links to a copy that was not checked.
if [ -d "$dir" ]; then
  if diff -r "$tmp" "$dir" 2>&1 | grep -v -F "Only in $dir" | grep -q .; then
    echo "vibest: $dir differs from the $version download; nothing was changed (remove it and install again)" >&2
    exit 1
  fi
else
  mv "$tmp" "$dir"
fi

# The new link is prepared, then the records written, then the link replaced: until that last step, a failure leaves the
# old install as it was.
ln -sfn "$dir/bin/vibest" "$bin/.vibest.new"
previous=$(cat "$share/current" 2>/dev/null || true)
linked=$(readlink "$bin/vibest" 2>/dev/null || true)
if [ -n "$releases" ]; then printf '%s\n' "$releases" > "$share/releases"; else rm -f "$share/releases"; fi
printf '%s\n' "$version" > "$share/current"
# Replace the link in one step: a vibest started meanwhile runs the old version or the new one, never neither.
if ! mv -f "$bin/.vibest.new" "$bin/vibest"; then
  printf '%s\n' "$previous" > "$share/current"
  echo "vibest: could not replace $bin/vibest; it is unchanged" >&2
  exit 1
fi
if [ "$("$bin/vibest" --version 2>/dev/null)" != "vibest v$version" ]; then
  printf '%s\n' "$previous" > "$share/current"
  if [ -n "$linked" ]; then
    ln -sfn "$linked" "$bin/vibest"
    echo "vibest: $bin/vibest did not run $version; it links to $linked again" >&2
  else
    rm -f "$bin/vibest"
    echo "vibest: $bin/vibest did not run $version and was removed" >&2
  fi
  exit 1
fi

# Keep this version, the one installed before it, and any a running process can still execute: vibestd runs its
# bin/vibest, and each agent reaches its version through its environment (VIBEST_CLI_PATH, the canonical path, and that bin
# first on PATH) and loaded its harness plugin from there (a deleted --plugin-dir unloads Claude's hooks). ps axeww lists
# each process's pid, arguments and environment, unabridged; it is trusted only when the marker in its own environment
# shows in its output (a ps that prints no environment, such as busybox's, shows arguments only), and otherwise nothing
# is removed. A version matches through the versions directory as given and as resolved (pwd -P). A download folder is
# removed only when the pid its name holds is not in that list. vibest upgrade follows the same rule (go/update/prune.go).
# ponytail: processes of this machine only; agents on a remote machine are not seen.
marker="vibest-ps-$$-$(date +%s)-$(od -An -N8 -tx1 /dev/urandom 2>/dev/null | tr -d ' \n')"
running=$(VIBEST_PS_MARKER=$marker ps axeww -o pid= -o command= 2>/dev/null || true)
versions_real=$(cd "$share/versions" && pwd -P)
case "$running" in
  *"$marker"*)
    for old in "$share/versions"/* "$share/versions"/.download.*; do
      [ -e "$old" ] || continue
      name=$(basename "$old")
      case "$name" in
        .download.*)
          pid=${name#.download.}
          case "$pid" in *-*) pid=${pid%%-*} ;; *) continue ;; esac
          case "$pid" in '' | *[!0-9]*) continue ;; esac
          printf '%s\n' "$running" | awk '{ print $1 }' | grep -qx "$pid" && continue
          ;;
        *)
          [ "$name" = "$version" ] || [ "$name" = "$previous" ] && continue
          case "$running" in *"$old/"* | *"$versions_real/$name/"*) continue ;; esac
          ;;
      esac
      rm -rf "$old" || true
    done
    ;;
esac

echo "vibest $version installed: $bin/vibest"
on_path=1
case ":$PATH:" in
  *":$bin:"*) ;;
  *)
    on_path=""
    dir=$bin
    case "$bin" in "$HOME"/*) dir="\$HOME${bin#"$HOME"}" ;; esac
    paste="echo 'export PATH=\"$dir:\$PATH\"' >>"
    case "$os ${SHELL:-}" in
      *"/zsh") paste="$paste ~/.zshrc" ;;
      "darwin "*"/bash") paste="$paste ~/.bash_profile" ;;
      *"/bash") paste="$paste ~/.bashrc" ;;
      *"/fish") paste="fish_add_path \"$dir\"" ;;
      *) paste="" ;;
    esac
    if [ -n "$paste" ]; then
      printf 'Paste this line and open a new terminal:\n\n  %s\n\n' "$paste"
    else
      echo "Add $bin to your PATH to run vibest."
    fi
    ;;
esac
if [ -z "$previous$linked" ]; then
  if [ -n "$on_path" ]; then
    echo "Run vibest in the folder you want to work in."
  else
    echo "Then run vibest in the folder you want to work in."
  fi
fi
