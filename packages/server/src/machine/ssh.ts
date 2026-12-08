import { compareVersions } from "@vibest/schema/semver"

export const REMOTE_LINE = `sh -c 'l=$("$SHELL" -lc env </dev/null 2>/dev/null | sed -n "s/^PATH=//p" | tail -n 1); PATH=$HOME/.local/bin:\${l:+$l:}$PATH; export PATH; p=$(command -v vibest) || { echo "vibest is not installed here" >&2; exit 127; }; exec "$p" connect'`

const NAME = /^[A-Za-z0-9._-]+$/
const UNSAFE = /[\p{Cc}\s]/u

export const nameProblem = (name: string) =>
  NAME.test(name) ? undefined : `machine name ${JSON.stringify(name)}: use only letters, digits, -, _ and .`

export const targetProblem = (target: string) => {
  const at = target.indexOf("@")

  if (target === "") return "the ssh target is empty"

  if (new TextEncoder().encode(target).length > 1024) return "the ssh target is longer than 1024 bytes"

  if (UNSAFE.test(target)) return "the ssh target has a space or a control character"

  if (target.startsWith("-")) return "the ssh target starts with -"

  if (at !== -1 && target.slice(0, at).includes(":"))
    return "the ssh target names a password; use a key (ssh-agent or ~/.ssh/config)"

  return undefined
}

export const sshArgv = (target: string) => {
  const port = /^(.+):(\d+)$/.exec(target)

  return [
    "ssh",
    "-o",
    "BatchMode=yes",
    "-o",
    "ServerAliveInterval=15",
    "-o",
    "ServerAliveCountMax=3",
    ...(port === null ? [target] : ["-p", port[2]!, port[1]!]),
    REMOTE_LINE,
  ]
}

export const advice = (name: string, theirs: string, here: string, saved = true) => {
  const order = compareVersions(theirs, here)

  return order < 0
    ? saved
      ? `run vibest machine update ${name}`
      : "vibest machine add --install installs this version there"
    : order > 0
      ? "update this machine (vibest update)"
      : "install one release on both machines"
}
