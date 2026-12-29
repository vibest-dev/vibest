import { isOutdated } from "@vibest/schema/semver"
import { VIBEST_TOO_OLD } from "@vibest/state/vibest-model"

export const UPGRADE_COMMAND = "vibest upgrade"

const UPDATE_TIMEOUT_MS = 300_000
const WITH_INSTALL_FOLDER = 'PATH="$PATH:$HOME/.local/bin"; '
const NPM_NOISE = ["code ", "syscall ", "errno ", "path ", "dest "] as const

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

export const upgradeArgv = (layoutVersion: string | undefined): [string, string[]] =>
  layoutVersion !== undefined && layoutVersion !== ""
    ? [
        "sh",
        ["-c", `${WITH_INSTALL_FOLDER}vibest upgrade --to "$1" && vibest server start`, "vibest-update", layoutVersion],
      ]
    : ["sh", ["-c", `${WITH_INSTALL_FOLDER}vibest upgrade && vibest server start`, "vibest-update"]]

export const runVibestUpdate = async (
  run: VibestUpdateExec,
  layoutVersion: string | undefined,
): Promise<VibestUpdateResult> => {
  const [command, args] = upgradeArgv(layoutVersion)

  const ran = await run(command, args, { timeout: UPDATE_TIMEOUT_MS }).catch((error): null => {
    void error

    return null
  })

  if (ran === null) return { ok: false, reason: "could not run vibest upgrade" }

  if (ran.code === 0) return { ok: true, reason: null }

  const combined = [ran.stderr, ran.stdout].filter((part) => part.trim() !== "").join("\n")

  return { ok: false, reason: shortReason(combined) || `exited with status ${ran.code}` }
}
