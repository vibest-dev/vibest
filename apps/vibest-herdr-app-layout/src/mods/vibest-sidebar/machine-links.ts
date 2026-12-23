import { loginCommand, type VibestEnvironment } from "@vibest/state/vibest-model"

import { isProjectSpace } from "../../shared/project-space.ts"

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

export const upgradeCommand = (
  spaces: readonly { readonly id: string; readonly machine: string | null; readonly active: boolean }[],
  argv: readonly string[],
) => {
  const plain = spaces.filter((s) => s.machine === null && !isProjectSpace(s.id))
  const local = plain.find((s) => s.active) ?? plain[0]
  const name = argv.join(" ")

  return local
    ? (["tab.new", { space: local.id, name, argv: [...argv] }] as const)
    : (["space.new", { machine: "", tab: name, argv: [...argv] }] as const)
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
