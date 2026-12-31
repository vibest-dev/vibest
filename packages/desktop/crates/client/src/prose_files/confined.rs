//! POSIX shell helpers that canonicalize allowed roots and candidate paths (following symbolic links) and verify
//! confinement inside an allowed root before probing or reading any file.

use std::sync::Arc;

use crate::exec::{Command, Output};

/// Wraps a POSIX sh body with canonical root/target resolution (`real_dir`, `real_path`, `inside`).
/// Arguments before `--` are allowed root directories; arguments after `--` are candidate paths.
macro_rules! confined_script {
    ($body:literal) => {
        concat!(
            r#"export LC_ALL=C
set -f
real_dir() {
  (cd -P -- "$1" 2>/dev/null && pwd -P)
}
real_path() {
  p=$1; i=0
  while [ $i -lt 40 ]; do
    i=$((i + 1))
    case $p in -*) p="./$p" ;; esac
    d=$(dirname -- "$p")
    b=$(basename -- "$p")
    if [ "$b" = "/" ] || [ "$b" = "." ] || [ "$b" = ".." ]; then
      real_dir "$p"
      return $?
    fi
    rd=$(real_dir "$d") || return 1
    case $rd in
      /) p="/$b" ;;
      *) p="$rd/$b" ;;
    esac
    if [ -L "$p" ]; then
      t=$(readlink "$p") || return 1
      case $t in
        /*) p=$t ;;
        *) p="$rd/$t" ;;
      esac
    else
      printf '%s\n' "$p"
      return 0
    fi
  done
  return 1
}
roots=""
while [ $# -gt 0 ]; do
  a=$1; shift
  [ "$a" = "--" ] && break
  r=$(real_dir "$a") || continue
  roots="${roots}${r}
"
done
inside() {
  old_ifs=$IFS; IFS='
'
  for r in $roots; do
    IFS=$old_ifs
    case $r in
      /) case $1 in /*) [ "$1" != "/" ] && return 0 ;; esac ;;
      *) case $1 in "${r%/}/"*) return 0 ;; esac ;;
    esac
  done
  IFS=$old_ifs
  return 1
}
"#,
            $body
        )
    };
}

/// Reads the first confined regular image candidate, writing `<real_path>\0<bytes>`.
pub(super) const READ_CONFINED_IMAGE: &str = confined_script!(
    r#"for path do
  rp=$(real_path "$path") || continue
  inside "$rp" || continue
  [ -f "$rp" ] && [ -r "$rp" ] || continue
  printf '%s\0' "$rp"
  cat -- "$rp"
  exit 0
done
exit 3"#
);

/// Checks each candidate for an existing regular file whose real target stays inside allowed roots (`1` or `0` per line).
pub(super) const EXISTS_CONFINED: &str = confined_script!(
    r#"for path do
  if rp=$(real_path "$path") && inside "$rp" && [ -f "$rp" ]; then
    printf '1\n'
  else
    printf '0\n'
  fi
done"#
);

/// Checks each candidate for a confined regular file (`f`), directory (`d`), or missing/outside (`0`) per line.
pub(super) const STAT_CONFINED: &str = confined_script!(
    r#"for path do
  if rp=$(real_path "$path") && inside "$rp"; then
    if [ -d "$rp" ]; then
      printf 'd\n'
    elif [ -f "$rp" ]; then
      printf 'f\n'
    else
      printf '0\n'
    fi
  else
    printf '0\n'
  fi
done"#
);

/// Confined Markdown link finder used by `Store::open_markdown_link`; checks `inside` before `stat` or `head`.
pub(crate) const FIND_CONFINED: &str = confined_script!(
    r#"n=0
for path do
  n=$((n + 1))
  rp=$(real_path "$path") || continue
  inside "$rp" || continue
  if [ -d "$rp" ]; then
    kind=folder
  elif [ -f "$rp" ]; then
    kind=text
    [ "$(head -c 8000 "$rp" | wc -c)" = "$(head -c 8000 "$rp" | tr -d '\000' | wc -c)" ] || kind=binary
  else
    continue
  fi
  printf '%s\0%s\0%s' "$n" "$kind" "$rp"
  exit 0
done
exit 3"#
);

/// Builds a confined shell command passing `roots` before `--` and `candidates` after `--`.
pub(crate) fn confined_command<'a>(
    on: Option<&str>,
    script: &'a str,
    name: &'a str,
    roots: &[&'a str],
    candidates: impl IntoIterator<Item = &'a str>,
) -> Command {
    let argv: Vec<&'a str> = ["sh", "-c", script, name]
        .into_iter()
        .chain(roots.iter().copied())
        .chain(std::iter::once("--"))
        .chain(candidates)
        .collect();
    Command::new(on, None, &argv)
}

pub(super) fn parse_image_output(output: Output) -> Option<(String, Arc<[u8]>)> {
    if !output.ok() || output.truncated {
        return None;
    }
    let nul = output.stdout.iter().position(|&b| b == 0)?;
    let path = std::str::from_utf8(&output.stdout[..nul]).ok()?;
    let bytes = &output.stdout[nul + 1..];
    if path.is_empty() || bytes.is_empty() {
        return None;
    }
    Some((path.to_owned(), Arc::from(bytes)))
}
