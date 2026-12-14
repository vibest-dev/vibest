import { hcMachine, loginCommand, type VibestEnvironment } from "../../shared/vibest-model.ts"

export type MachineLinkStatus = "not-added" | VibestEnvironment["status"]

export type MachineLink = { readonly name: string; readonly why: string } & (
  | { readonly status: "not-added"; readonly environmentId?: never }
  | { readonly status: VibestEnvironment["status"]; readonly environmentId: string }
)

export type ConnectAttempt = "connecting" | "failed" | "incompatible" | "taken"

export const refusedAttempt = (tag: string): ConnectAttempt => {
  if (tag === "EnvironmentIncompatible") return "incompatible"

  return tag === "EnvironmentAlreadyAdded" ? "taken" : "failed"
}

const failureNote = (name: string, attempt: ConnectAttempt): string => {
  if (attempt === "incompatible") return "Runs another vibest version"

  if (attempt === "taken") return "Is connected under another name"

  return `Couldn't connect ${name}. Check that vibest is installed there and ssh needs no password`
}

export type ConnectAttempts = ReadonlyMap<string, ConnectAttempt>

export interface MachineLinkRow {
  readonly environmentId?: string
  readonly name: string
  readonly badge: string
  readonly note: string
  readonly detail: string | null
  readonly why: string
  readonly canConnect: boolean
  readonly login: string | null
}

export interface HerdrMachineRow {
  readonly name: string
  readonly target: string
  readonly via?: boolean
}

const CONNECTING = "Connecting…"

const NOTES = {
  "not-added": "Not connected to vibest",
  connecting: CONNECTING,
  needs_login: "Needs a login",
  needs_upgrade: "Runs another vibest version",
  unreachable: "Can't be reached",
} as const satisfies Record<Exclude<MachineLinkStatus, "connected">, string>

const BADGES = {
  "not-added": "",
  connecting: CONNECTING,
  needs_login: "",
  needs_upgrade: "Update vibest",
  unreachable: "Offline",
} as const satisfies Record<Exclude<MachineLinkStatus, "connected">, string>

export const machineLinks = (
  herdrMachines: readonly (string | null)[],
  environments: readonly VibestEnvironment[],
  listedTargets: readonly HerdrMachineRow[] | null,
): MachineLink[] => {
  const known = new Set(environments.map(hcMachine))
  const reached = new Set(environments.map((e) => e.target.destination))

  const adopted = (name: string) =>
    listedTargets?.some((row) => row.name === name && row.via !== true && reached.has(row.target)) ?? true

  return [
    ...herdrMachines.flatMap((name): MachineLink[] =>
      name === null || known.has(name) || adopted(name) ? [] : [{ name, status: "not-added", why: "" }],
    ),
    ...environments.map(({ environmentId, name, status, why }) => ({ environmentId, name, status, why: why ?? "" })),
  ]
}

export const openAttempts = (attempts: ConnectAttempts, links: readonly MachineLink[]): ConnectAttempts => {
  const open = new Set(links.flatMap((link) => (link.status === "not-added" ? [link.name] : [])))

  return new Map([...attempts].flatMap((entry) => (open.has(entry[0]) ? [entry] : [])))
}

export const machineLinkRows = (links: readonly MachineLink[], attempts: ConnectAttempts): MachineLinkRow[] =>
  links.flatMap((link): MachineLinkRow[] => {
    if (link.status === "connected") return []

    const attempt = link.status === "not-added" ? attempts.get(link.name) : undefined

    const row: Pick<MachineLinkRow, "name" | "why" | "login"> = { name: link.name, why: link.why, login: null }

    if (attempt === "connecting")
      return [{ ...row, badge: CONNECTING, note: CONNECTING, detail: null, canConnect: false }]

    if (attempt !== undefined) {
      const note = failureNote(link.name, attempt)

      return [{ ...row, badge: "", note, detail: note, canConnect: true }]
    }

    return [
      {
        ...row,
        ...(link.environmentId && { environmentId: link.environmentId }),
        badge: BADGES[link.status],
        note: NOTES[link.status],
        detail: null,
        canConnect: link.status === "not-added",
        login: link.status === "needs_login" ? loginCommand(link.environmentId) : null,
      },
    ]
  })

export const sshTarget = (rows: readonly HerdrMachineRow[], name: string): string | null => {
  const row = rows.find((r) => r.name === name)

  return row === undefined || row.via === true ? null : row.target
}
