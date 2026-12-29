import { LAYOUT_TOO_OLD, NOT_CONNECTED, REFUSED, VIBEST_TOO_OLD } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import { vibestShellArgv } from "./vibest-shell.ts"
import {
  isCurrentVibest,
  runVibestUpdate,
  shortReason,
  updateFailureText,
  updateTitle,
  upgradeSteps,
  vibestUpdateOffer,
} from "./vibest-update.ts"

describe("vibestUpdateOffer and isCurrentVibest", () => {
  it("asks without Later when vibestd refused the layout as too old, even if put off earlier", () => {
    expect(vibestUpdateOffer(VIBEST_TOO_OLD, "0.0.9", "0.0.10", false)).toEqual({ shown: true, canWait: false })
    expect(vibestUpdateOffer(VIBEST_TOO_OLD, "0.0.9", undefined, true)).toEqual({ shown: true, canWait: false })
  })

  it("asks with Later when connected to an older vibestd, and hides after putOff", () => {
    expect(vibestUpdateOffer("", "0.0.10", "0.0.11", false)).toEqual({ shown: true, canWait: true })
    expect(vibestUpdateOffer("", "0.0.10-beta.2", "0.0.10", false)).toEqual({ shown: true, canWait: true })
    expect(vibestUpdateOffer("", "0.0.10", "0.0.11", true)).toEqual({ shown: false, canWait: false })
  })

  it("never asks when connected to an equal or newer vibestd, or on refusals for another reason", () => {
    const hidden = { shown: false, canWait: false }

    expect(vibestUpdateOffer("", "0.0.11", "0.0.11", false)).toEqual(hidden)
    expect(vibestUpdateOffer("", "0.0.12", "0.0.11", false)).toEqual(hidden)
    expect(vibestUpdateOffer("", "0.0.10", undefined, false)).toEqual(hidden)
    expect(vibestUpdateOffer("", "", "0.0.11", false)).toEqual(hidden)
    expect(vibestUpdateOffer(LAYOUT_TOO_OLD, "0.0.10", "0.0.11", false)).toEqual(hidden)
    expect(vibestUpdateOffer(NOT_CONNECTED, "0.0.10", "0.0.11", false)).toEqual(hidden)
    expect(vibestUpdateOffer(REFUSED, "0.0.10", "0.0.11", false)).toEqual(hidden)
  })

  it("requires a known current version when layoutVersion is set", () => {
    expect(isCurrentVibest("", "", "0.0.11")).toBe(false)
    expect(isCurrentVibest("", "0.0.10", "0.0.11")).toBe(false)
    expect(isCurrentVibest("", "0.0.11", "0.0.11")).toBe(true)
    expect(isCurrentVibest("", "0.0.12", "0.0.11")).toBe(true)
    expect(isCurrentVibest(NOT_CONNECTED, "0.0.11", "0.0.11")).toBe(false)
    expect(isCurrentVibest("", "", undefined)).toBe(true)
  })
})

describe("update copy and shortReason", () => {
  it("names this Mac or this computer and the layout", () => {
    expect(updateTitle("this Mac")).toBe("Vibest on this Mac is older than the layout.")
    expect(updateTitle("this computer")).toBe("Vibest on this computer is older than the layout.")
    expect(updateFailureText("")).toBe("The update failed.")
    expect(updateFailureText("permission denied")).toBe("The update failed: permission denied.")
  })

  it("extracts the installer error line out of npm noise under UpgradeFailed", () => {
    const npmOut = [
      "UpgradeFailed: npm exited with 243",
      "npm error code EACCES",
      "npm error syscall mkdir",
      "npm error path /usr/local/lib/node_modules/@vibest",
      "npm error errno -13",
      "npm error EACCES: permission denied, mkdir '/usr/local/lib/node_modules/@vibest'",
      "(exit 243)",
    ].join("\n")

    expect(shortReason(npmOut)).toBe("permission denied, mkdir '/usr/local/lib/node_modules/@vibest'")
    expect(shortReason("UpgradeFailed: checksum mismatch. Try again.")).toBe("checksum mismatch")
    expect(shortReason("Error: network unreachable.")).toBe("network unreachable")
    expect(shortReason("")).toBe("")
  })
})

describe("runVibestUpdate and vibestShellArgv", () => {
  it("runs both commands through an interactive login shell with no terminal and the configured VIBEST_HOME", async () => {
    const seen: Array<{ command: string; args: string[] }> = []

    const result = await runVibestUpdate(
      async (command, args) => {
        seen.push({ command, args })

        return { code: 0, stdout: "", stderr: "" }
      },
      "0.0.11",
      "/tmp/custom-vibest",
    )

    expect(result).toEqual({ ok: true, reason: null })
    expect(seen).toEqual([
      { command: "/bin/sh", args: vibestShellArgv("vibest upgrade --to '0.0.11'", "/tmp/custom-vibest")[1] },
      { command: "/bin/sh", args: vibestShellArgv("vibest server start", "/tmp/custom-vibest")[1] },
    ])

    const script = seen[0]!.args[1]!

    expect(script).toContain('export VIBEST_HOME="$1"')
    expect(script).toContain('PATH="$PATH:$HOME/.local/bin" "${SHELL:-/bin/sh}" -l -i -c "$2" </dev/null >/dev/null')
    expect(seen[0]!.args[3]).toBe("/tmp/custom-vibest")
    expect(seen[1]!.args[3]).toBe("/tmp/custom-vibest")
  })

  it("runs vibest upgrade without --to in dev builds and stops on the first failing step", async () => {
    expect(upgradeSteps(undefined)).toEqual(["vibest upgrade", "vibest server start"])

    const seen: string[] = []

    const result = await runVibestUpdate(
      async (_command, args) => {
        seen.push(args.at(-1)!)

        return {
          code: 1,
          stdout: "",
          stderr: "UpgradeFailed: download failed\nERR_CONNECTION_REFUSED: host offline\n(exit 1)\n",
        }
      },
      undefined,
      "/tmp/custom-vibest",
    )

    expect(seen).toEqual(["vibest upgrade"])
    expect(result).toEqual({ ok: false, reason: "host offline" })
  })
})
