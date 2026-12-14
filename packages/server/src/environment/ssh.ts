import type { Environment } from "@vibest/schema/environment"
import { compareVersions } from "@vibest/schema/semver"

export const REMOTE_LINE = `sh -c 'r() { t=$(mktemp) || return; "$SHELL" "$1" env >"$t" 2>&1 & s=$!; (sleep 8; kill -9 $s) >/dev/null & w=$!; wait $s && sed -n "s/^PATH=//p" "$t" | tail -n 1; kill $w; rm -f "$t"; }; l=$(r -lic </dev/null 2>/dev/null); [ -n "$l" ] || l=$(r -lc </dev/null 2>/dev/null); PATH=$HOME/.local/bin:\${l:+$l:}$PATH; export PATH; p=$(command -v vibest) || { echo "vibest is not installed here" >&2; exit 127; }; exec "$p" connect'`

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

export const install = (environmentId: Environment.Id | undefined) =>
  environmentId !== undefined
    ? `run vibest environment upgrade ${environmentId}`
    : "vibest environment add --install installs this version there"

export const advice = (environmentId: Environment.Id | undefined, theirs: string, here: string) => {
  const order = compareVersions(theirs, here)

  return order < 0
    ? install(environmentId)
    : order > 0
      ? "update this environment (vibest upgrade)"
      : "install one release on both environments"
}
