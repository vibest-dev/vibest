import { loginCommand, type VibestEnvironment } from "../../shared/vibest-model.ts"

type Disconnected = Exclude<VibestEnvironment["status"], "connected">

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
  unreachable: "Can't be reached",
} as const satisfies Record<Disconnected, string>

const BADGES = {
  connecting: "Connecting…",
  needs_login: "",
  needs_upgrade: "Update vibest",
  unreachable: "Offline",
} as const satisfies Record<Disconnected, string>

export const machineLinkRows = (environments: readonly VibestEnvironment[]): MachineLinkRow[] =>
  environments.flatMap(({ environmentId, name, status, why }): MachineLinkRow[] =>
    status === "connected"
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
