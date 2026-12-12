import { loginCommand, type VibestMachine } from "../../shared/vibest-model.ts"

export type MachineLinkStatus = "not-added" | VibestMachine["status"]

export interface MachineLink {
  readonly name: string
  readonly status: MachineLinkStatus
  readonly why: string
}

export type ConnectAttempt = "connecting" | "failed" | "incompatible" | "taken"

export const refusedAttempt = (tag: string): ConnectAttempt => {
  if (tag === "MachineIncompatible") return "incompatible"

  return tag === "MachineAlreadyAdded" ? "taken" : "failed"
}

const failureNote = (name: string, attempt: ConnectAttempt): string => {
  if (attempt === "incompatible") return "Runs another vibest version"

  if (attempt === "taken") return "Is connected under another name"

  return `Couldn't connect ${name}. Check that vibest is installed there and ssh needs no password`
}

export type ConnectAttempts = ReadonlyMap<string, ConnectAttempt>

export interface MachineLinkRow {
  readonly name: string
  readonly note: string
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

export const machineLinks = (
  herdrMachines: readonly (string | null)[],
  vibestMachines: readonly VibestMachine[],
): MachineLink[] => {
  const known = new Map(vibestMachines.map((m) => [m.name, m]))
  const remote = herdrMachines.flatMap((name) => (name === null ? [] : [name]))

  return [...new Set([...remote, ...known.keys()])].map((name) => ({
    name,
    status: known.get(name)?.status ?? "not-added",
    why: known.get(name)?.why ?? "",
  }))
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

    if (attempt === "connecting") return [{ ...row, note: CONNECTING, canConnect: false }]

    if (attempt !== undefined) return [{ ...row, note: failureNote(link.name, attempt), canConnect: true }]

    return [
      {
        ...row,
        note: NOTES[link.status],
        canConnect: link.status === "not-added",
        login: link.status === "needs_login" ? loginCommand(link.name) : null,
      },
    ]
  })

export const sshTarget = (rows: readonly HerdrMachineRow[], name: string): string | null => {
  const row = rows.find((r) => r.name === name)

  return row === undefined || row.via === true ? null : row.target
}
