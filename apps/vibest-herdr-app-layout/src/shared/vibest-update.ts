import { isOutdated } from "@vibest/schema/semver"
import { VIBEST_TOO_OLD } from "@vibest/state/vibest-model"

import { shellQuote, UPGRADE_COMMAND, vibestShellArgv } from "./vibest-shell.ts"

export { UPGRADE_COMMAND }

const UPDATE_TIMEOUT_MS = 300_000
const WAIT_RECONNECT_MS = 15_000
const NPM_NOISE = ["code ", "syscall ", "errno ", "path ", "dest "] as const

export type VibestUpdatePhase = "idle" | "running" | "waiting" | "failed"

export interface VibestUpdateStatus {
  readonly token: string
  readonly open: boolean
  readonly phase: VibestUpdatePhase
  readonly putOff: boolean
}

export interface VibestUpdateStore {
  readonly read: () => VibestUpdateStatus | null
  readonly write: (status: VibestUpdateStatus) => void
}

export interface VibestUpdateOffer {
  readonly shown: boolean
  readonly canWait: boolean
}

export interface VibestUpdateExec {
  (
    command: string,
    args: string[],
    options?: { timeout?: number },
  ): Promise<{ code: number; stdout: string; stderr: string }>
}

export interface VibestUpdateResult {
  readonly ok: boolean
  readonly reason: string | null
}

export const updateTitle = (place: string): string => `Vibest on ${place} is older than the layout.`

export const updateFailureText = (reason: string): string =>
  reason === "" ? "The update failed." : `The update failed: ${reason}.`

export const isCurrentVibest = (note: string, vibestdVersion: string, layoutVersion: string | undefined): boolean => {
  if (note !== "") return false

  if (layoutVersion === undefined || layoutVersion === "") return true

  return vibestdVersion !== "" && !isOutdated(vibestdVersion, layoutVersion)
}

export const vibestUpdateOffer = (
  note: string,
  vibestdVersion: string,
  layoutVersion: string | undefined,
  putOff: boolean,
): VibestUpdateOffer => {
  if (note === VIBEST_TOO_OLD) return { shown: true, canWait: false }

  const connectedOlder = note === "" && isOutdated(vibestdVersion || undefined, layoutVersion)

  if (connectedOlder && !putOff) return { shown: true, canWait: true }

  return { shown: false, canWait: false }
}

const npmReason = (line: string): string | null => {
  const npm = line.startsWith("npm error ")
    ? line.slice("npm error ".length)
    : line.startsWith("npm ERR! ")
      ? line.slice("npm ERR! ".length)
      : null

  if (npm !== null) return NPM_NOISE.some((detail) => npm.startsWith(detail)) ? null : npm

  return line.includes("ERR_") || line.toLowerCase().includes("error") ? line : null
}

export const shortReason = (said: string): string => {
  const lines = said
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "")

  if (lines.length === 0) return ""

  const tagged = lines.findIndex((line) => line.startsWith("UpgradeFailed: "))
  const first = tagged >= 0 ? lines[tagged]! : lines[lines.length - 1]!
  const rest = tagged >= 0 ? lines.slice(tagged + 1) : []

  let ofInstaller: string | null = null

  for (const line of rest) {
    if (line.startsWith("(exit ")) break

    const found = npmReason(line)

    if (found !== null) {
      ofInstaller = found
      break
    }
  }

  const line = ofInstaller ?? first
  const colon = line.indexOf(": ")
  const words = colon > 0 && !line.slice(0, colon).includes(" ") ? line.slice(colon + 2) : line
  const sentence = words.split(". ")[0] ?? ""

  return sentence.replace(/[.:]+$/, "")
}

export const upgradeSteps = (layoutVersion: string | undefined): readonly string[] => [
  layoutVersion !== undefined && layoutVersion !== ""
    ? `${UPGRADE_COMMAND} --to ${shellQuote(layoutVersion)}`
    : UPGRADE_COMMAND,
  "vibest server start",
]

export const runVibestUpdate = async (
  run: VibestUpdateExec,
  layoutVersion: string | undefined,
  vibestHomeDir = "",
): Promise<VibestUpdateResult> => {
  for (const step of upgradeSteps(layoutVersion)) {
    const [command, args] = vibestShellArgv(step, vibestHomeDir)

    const ran = await run(command, args, { timeout: UPDATE_TIMEOUT_MS }).catch((error): null => {
      void error

      return null
    })

    if (ran === null) return { ok: false, reason: `could not run ${step}` }

    if (ran.code !== 0) {
      const combined = [ran.stderr, ran.stdout].filter((part) => part.trim() !== "").join("\n")

      return { ok: false, reason: shortReason(combined) || `exited with status ${ran.code}` }
    }
  }

  return { ok: true, reason: null }
}

export interface VibestUpdateDialogHost {
  readonly token: string
  readonly layoutVersion: string | undefined
  readonly store: VibestUpdateStore
  readonly exec: VibestUpdateExec
  readonly homeDir: () => Promise<string>
  readonly currentFeed: () => { readonly note: string; readonly version: string }
  readonly closeOverlay: () => void
  readonly notify: () => void
  readonly after: (ms: number, then: () => void) => void
}

export interface VibestUpdateDialogSnapshot {
  readonly canWait: boolean
  readonly running: boolean
  readonly failure: string | null
  readonly copied: boolean
}

export class VibestUpdateDialogState {
  step: VibestUpdatePhase = "idle"
  failure: string | null = null
  copied = false
  lastCanWait = false
  finished = false
  private closed = false

  constructor(readonly host: VibestUpdateDialogHost) {}

  private putOffNow(): boolean {
    const saved = this.host.store.read()

    return saved?.token === this.host.token ? saved.putOff : false
  }

  private publish(open: boolean, phase: VibestUpdatePhase, putOff = this.putOffNow()): void {
    if (this.host.token === "") return

    this.host.store.write({ token: this.host.token, open, phase, putOff })
  }

  mount(): void {
    this.closed = false
    this.publish(true, this.step)
  }

  unmount(): void {
    if (this.closed) return

    this.closed = true
    const saved = this.host.store.read()

    if (saved?.token === this.host.token && !saved.open) return

    const shouldPutOff = !this.finished && this.lastCanWait && this.step !== "running" && this.step !== "waiting"

    this.publish(false, "idle", this.putOffNow() || shouldPutOff)
  }

  dismiss(putOff: boolean): void {
    if (this.closed) return

    this.closed = true
    this.finished = !putOff
    this.publish(false, "idle", this.putOffNow() || putOff)
    this.host.closeOverlay()
  }

  markCopied(): void {
    this.copied = true
    this.host.notify()
  }

  async begin(): Promise<void> {
    if (this.step === "running" || this.step === "waiting") return

    this.step = "running"
    this.failure = null
    this.copied = false
    this.publish(true, "running")
    this.host.notify()

    const homeDir = await this.host.homeDir().catch(() => "")
    const result = await runVibestUpdate(this.host.exec, this.host.layoutVersion, homeDir)

    if (this.closed) return

    if (!result.ok) {
      this.step = "failed"
      this.failure = result.reason ?? ""
      this.publish(true, "failed")
      this.host.notify()

      return
    }

    this.step = "waiting"
    this.publish(true, "waiting")
    this.host.notify()

    this.host.after(WAIT_RECONNECT_MS, () => {
      if (this.closed || this.step !== "waiting") return

      const { note, version } = this.host.currentFeed()

      if (isCurrentVibest(note, version, this.host.layoutVersion)) {
        this.dismiss(false)

        return
      }

      this.step = "failed"
      this.failure = note === "" ? "Vibest is still older than the layout" : "Vibest did not reconnect"
      this.publish(true, "failed")
      this.host.notify()
    })
  }

  sync(note: string, vibestdVersion: string, live: boolean): VibestUpdateDialogSnapshot {
    const offer = vibestUpdateOffer(note, vibestdVersion, this.host.layoutVersion, false)
    const current = isCurrentVibest(note, vibestdVersion, this.host.layoutVersion)
    const running = this.step === "running" || this.step === "waiting"

    if (!running) {
      if (note === VIBEST_TOO_OLD) this.lastCanWait = false
      else if (offer.shown) this.lastCanWait = offer.canWait
    }

    if (live && !this.closed) {
      if ((this.step === "waiting" || this.step === "failed") && current) this.dismiss(false)
      else if (this.step === "idle" && !offer.shown) this.dismiss(false)
    }

    return {
      canWait: running ? false : this.lastCanWait,
      running,
      failure: this.step === "failed" ? (this.failure ?? "") : null,
      copied: this.copied,
    }
  }
}
