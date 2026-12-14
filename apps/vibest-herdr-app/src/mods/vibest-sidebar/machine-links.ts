import { loginCommand, type VibestEnvironment } from "../../shared/vibest-model.ts"

type Shown = Exclude<VibestEnvironment["status"], "connected" | "unreachable">

export interface MachineLinkRow {
  readonly environmentId: string
  readonly name: string
  readonly badge: string
  readonly note: string
  readonly why: string
  readonly login: string | null
}

const NOTES = {
  connecting: "Connecting…",
  needs_login: "Needs a login",
  needs_upgrade: "Runs another vibest version",
} as const satisfies Record<Shown, string>

const BADGES = {
  connecting: "Connecting…",
  needs_login: "",
  needs_upgrade: "Update vibest",
} as const satisfies Record<Shown, string>

export const machineLinkRows = (environments: readonly VibestEnvironment[]): MachineLinkRow[] =>
  environments.flatMap(({ environmentId, name, status, why }): MachineLinkRow[] =>
    status === "connected" || status === "unreachable"
      ? []
      : [
          {
            environmentId,
            name,
            badge: BADGES[status],
            note: NOTES[status],
            why: why ?? "",
            login: status === "needs_login" ? loginCommand(environmentId) : null,
          },
        ],
  )
