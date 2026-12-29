export const UPGRADE_COMMAND = "vibest upgrade"

const LOGIN_SHELL = [
  'log=$(mktemp "${TMPDIR:-/tmp}/vibest-layout.XXXXXX") || exit 1',
  "trap 'rm -f \"$log\"' EXIT",
  'if [ -n "$1" ]; then export VIBEST_HOME="$1"; fi',
  'PATH="$PATH:$HOME/.local/bin" "${SHELL:-/bin/sh}" -l -i -c "$2" </dev/null >/dev/null 2>"$log"',
  "code=$?",
  'cat "$log" >&2',
  'exit "$code"',
].join("\n")

export const shellQuote = (value: string): string => `'${value.replaceAll("'", "'\\''")}'`

export const vibestShellArgv = (line: string, vibestHomeDir = ""): [string, string[]] => [
  "/bin/sh",
  ["-c", LOGIN_SHELL, "vibest-shell", vibestHomeDir, line],
]
