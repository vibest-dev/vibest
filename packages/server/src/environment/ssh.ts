import { EnvironmentDown } from "@vibest/core/environment/link"
import type { Environment } from "@vibest/schema/environment"
import { LayerNode } from "@vibest/util/layer-node"
import { Context, Effect, type Scope } from "effect"
import type * as Socket from "effect/socket/Socket"

import type { Dialed } from "./dialed.ts"

export * as Ssh from "./ssh.ts"

export type PipeExit = { readonly code: number | undefined; readonly stderr: string }

export interface Pipe {
  readonly socket: Socket.Socket
  readonly exited: Effect.Effect<PipeExit>
}

export class Spawn extends Context.Service<
  Spawn,
  (argv: ReadonlyArray<string>) => Effect.Effect<Pipe, Error, Scope.Scope>
>()("@vibest/server/Ssh/Spawn") {}

export const spawnNode = LayerNode.unbound(Spawn)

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

const upgradeOf = (name: Environment.Name, target: string) => (environmentId: Environment.Id | undefined) =>
  environmentId !== undefined
    ? `run vibest environment upgrade ${environmentId}`
    : `vibest environment add ${name} --ssh ${target} --install installs this version there`

const exitReason = (exit: PipeExit) =>
  exit.stderr.trim().split("\n").at(-1)?.trim() || `ssh exited ${exit.code ?? "on a signal"}`

export const dial = (
  spawn: Spawn["Service"],
  home: string,
  name: Environment.Name,
  target: string,
  savedId: Environment.Id | undefined,
): Effect.Effect<Dialed, EnvironmentDown, Scope.Scope> =>
  spawn(sshArgv(target, controlPath(home, target))).pipe(
    Effect.mapError((e) => new EnvironmentDown({ message: `cannot run ssh: ${e.message}` })),
    Effect.map(({ socket, exited }) => ({
      socket,
      ended: Effect.map(exited, (exit) =>
        exit.code === 127
          ? new EnvironmentDown({
              message: `vibest is not installed on ${name}; ${upgradeOf(name, target)(savedId)}`,
              stop: "mismatch",
            })
          : wantsLogin(exit.stderr)
            ? new EnvironmentDown({
                message: `${target} wants a login typed by a person (a password or a code)`,
                stop: "login",
              })
            : new EnvironmentDown({ message: exitReason(exit) }),
      ),
      upgrade: upgradeOf(name, target),
      garbled: "check its shell startup files: nothing may print to stdout before vibest connect",
    })),
  )
