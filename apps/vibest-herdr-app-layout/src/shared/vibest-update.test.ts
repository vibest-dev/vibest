import { LAYOUT_TOO_OLD, NOT_CONNECTED, REFUSED, VIBEST_TOO_OLD } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import {
  runVibestUpdate,
  shortReason,
  updateFailureText,
  updateTitle,
  upgradeArgv,
  vibestUpdateOffer,
} from "./vibest-update.ts"

describe("vibestUpdateOffer", () => {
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

describe("runVibestUpdate", () => {
  it("runs vibest upgrade --to <layoutVersion> and starts the server when layoutVersion is known", async () => {
    const seen: Array<{ command: string; args: string[] }> = []

    const result = await runVibestUpdate(async (command, args) => {
      seen.push({ command, args })

      return { code: 0, stdout: "Upgraded to v0.0.11\n", stderr: "" }
    }, "0.0.11")

    expect(result).toEqual({ ok: true, reason: null })
    expect(seen).toEqual([{ command: "sh", args: upgradeArgv("0.0.11")[1] }])
    expect(seen[0]!.args).toContain("0.0.11")
  })

  it("runs vibest upgrade without --to in dev builds and returns shortReason on failure", async () => {
    const [command, args] = upgradeArgv(undefined)

    expect(command).toBe("sh")
    expect(args[1]).not.toContain("--to")

    const result = await runVibestUpdate(
      async () => ({
        code: 1,
        stdout: "",
        stderr: "UpgradeFailed: download failed\nERR_CONNECTION_REFUSED: host offline\n(exit 1)\n",
      }),
      undefined,
    )

    expect(result).toEqual({ ok: false, reason: "host offline" })
  })
})
