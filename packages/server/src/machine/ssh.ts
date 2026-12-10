import { MachineNamePattern } from "@vibest/schema/id"
import { compareVersions } from "@vibest/schema/semver"

export const REMOTE_LINE = `sh -c 'r() { t=$(mktemp) || return; "$SHELL" "$1" env >"$t" 2>&1 & s=$!; (sleep 8; kill -9 $s) >/dev/null & w=$!; wait $s && sed -n "s/^PATH=//p" "$t" | tail -n 1; kill $w; rm -f "$t"; }; l=$(r -lic </dev/null 2>/dev/null); [ -n "$l" ] || l=$(r -lc </dev/null 2>/dev/null); PATH=$HOME/.local/bin:\${l:+$l:}$PATH; export PATH; p=$(command -v vibest) || { echo "vibest is not installed here" >&2; exit 127; }; exec "$p" connect'`

const UNSAFE = /[\p{Cc}\s]/u

export const nameProblem = (name: string) =>
  MachineNamePattern.test(name)
    ? undefined
    : `machine name ${JSON.stringify(name)}: use only letters, digits, -, _ and ., and not . or .. alone`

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

const fnv1a = (text: string) => {
  let hash = 0xcbf29ce484222325n

  for (const byte of new TextEncoder().encode(text))
    hash = ((hash ^ BigInt(byte)) * 0x100000001b3n) & 0xffffffffffffffffn

  return hash
}

export const controlPath = (home: string, target: string) =>
  `${home}/ssh-${(fnv1a(target) & 0xffffffffffffn).toString(16).padStart(12, "0")}`

export const wantsLogin = (stderr: string) =>
  stderr.includes("Too many authentication failures") ||
  (stderr.includes("Permission denied") &&
    ["publickey", "keyboard-interactive", "password"].some((method) => stderr.includes(method)))

export const sshArgv = (target: string, control: string) => {
  const port = /^(.+):(\d+)$/.exec(target)

  return [
    "ssh",
    "-S",
    control,
    "-o",
    "ControlMaster=no",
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

export const install = (name: string, saved = true) =>
  saved ? `run vibest machine upgrade ${name}` : "vibest machine add --install installs this version there"

export const advice = (name: string, theirs: string, here: string, saved = true) => {
  const order = compareVersions(theirs, here)

  return order < 0
    ? install(name, saved)
    : order > 0
      ? "update this machine (vibest upgrade)"
      : "install one release on both machines"
}
