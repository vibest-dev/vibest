import { isProjectSpace } from "./project-space.ts"
import { loginCommand, type VibestEnvironment } from "./vibest-model.ts"

type Shown = Exclude<VibestEnvironment["status"], "connected" | "unreachable">

export interface MachineLinkRow {
  readonly environmentId: string
  readonly name: string
  readonly note: string
  readonly why: string
  readonly login: string | null
  readonly upgrade: Upgrade | null
}

export interface Upgrade {
  readonly argv: readonly string[]
  readonly target: string
}

const NOTES = {
  connecting: "Connecting…",
  needs_login: "Needs a login",
  needs_upgrade: "Runs another vibest version",
} as const satisfies Record<Shown, string>

const upgradeOf = (why: string, name: string): Upgrade | null => {
  const argv = /\bvibest (environment upgrade \S+|upgrade)\b/.exec(why)?.[0].split(" ")

  return argv ? { argv, target: argv[1] === "upgrade" ? "this computer" : name } : null
}

export interface ConnectionLine {
  readonly before: string
  readonly name: string
  readonly after: string
  readonly needsPerson: boolean
}

export const connectionLine = (environments: readonly VibestEnvironment[]): ConnectionLine | null => {
  const needs = environments.filter((e) => e.status === "needs_login" || e.status === "needs_upgrade")

  if (needs.length > 1)
    return { before: "", name: "", after: `${needs.length} environments need you`, needsPerson: true }

  const [one] = needs

  if (one !== undefined) {
    const after = one.status === "needs_login" ? " needs a login" : " runs another version"

    return { before: "", name: one.name, after, needsPerson: true }
  }

  const connecting = environments.filter((e) => e.status === "connecting")

  if (connecting.length === 0) return null

  const name = connecting.length === 1 ? connecting[0]!.name : `${connecting.length} environments`

  return { before: "Connecting to ", name, after: "…", needsPerson: false }
}

export const upgradeSpace = (
  spaces: readonly { readonly id: string; readonly machine: string | null; readonly active: boolean }[],
): string | null => {
  const plain = spaces.filter((s) => s.machine === null && !isProjectSpace(s.id))

  return (plain.find((s) => s.active) ?? plain[0])?.id ?? null
}

export const machineLinkRows = (environments: readonly VibestEnvironment[]): MachineLinkRow[] =>
  environments.flatMap((environment): MachineLinkRow[] => {
    const { environmentId, name, status, why } = environment

    return status === "connected" || status === "unreachable"
      ? []
      : [
          {
            environmentId,
            name,
            note: NOTES[status],
            why: why ?? "",
            login: status === "needs_login" ? loginCommand(environments, environment) : null,
            upgrade: status === "needs_upgrade" ? upgradeOf(why ?? "", name) : null,
          },
        ]
  })
