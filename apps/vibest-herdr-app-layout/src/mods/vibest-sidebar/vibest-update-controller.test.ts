import { NOT_CONNECTED, VIBEST_TOO_OLD } from "@vibest/state/vibest-model"
import { describe, expect, it } from "vitest"

import { VibestUpdateController } from "./vibest-update-controller.ts"

const make = (layoutVersion: string | undefined = "0.0.11") => {
  let putOff = false
  let running = false
  let next = 1
  const opened: string[] = []
  const closed: string[] = []

  const ctrl = new VibestUpdateController({
    layoutVersion,
    isPutOff: () => putOff,
    isRunning: () => running,
    open: () => {
      const id = `dlg-${next++}`

      opened.push(id)

      return id
    },
    close: (id) => closed.push(id),
  })

  return {
    ctrl,
    opened,
    closed,
    setPutOff: (v: boolean) => (putOff = v),
    setRunning: (v: boolean) => (running = v),
  }
}

describe("VibestUpdateController", () => {
  it("opens once when connected to an older vibestd and stays closed after Later until a new session", () => {
    const { ctrl, opened, closed, setPutOff } = make("0.0.11")

    ctrl.follow("", "0.0.10")
    ctrl.follow("", "0.0.10")
    expect(opened).toEqual(["dlg-1"])

    setPutOff(true)
    ctrl.follow("", "0.0.10")
    expect(closed).toEqual(["dlg-1"])

    ctrl.follow("", "0.0.10")
    expect(opened).toEqual(["dlg-1"])
  })

  it("opens on VIBEST_TOO_OLD refusal even after Later, and stays open while vibestd restarts during update", () => {
    const { ctrl, opened, closed, setPutOff, setRunning } = make("0.0.11")

    ctrl.follow("", "0.0.10")
    setPutOff(true)
    ctrl.follow("", "0.0.10")
    expect(closed).toEqual(["dlg-1"])

    ctrl.follow(VIBEST_TOO_OLD, "0.0.9")
    expect(opened).toEqual(["dlg-1", "dlg-2"])

    setRunning(true)
    ctrl.follow(NOT_CONNECTED, "0.0.9")
    expect(closed).toEqual(["dlg-1"])

    setRunning(false)
    ctrl.follow("", "0.0.11")
    expect(closed).toEqual(["dlg-1", "dlg-2"])
  })

  it("does not fight Esc by reopening while the same refusal stays active, and openNow reopens on demand", () => {
    const { ctrl, opened, closed } = make(undefined)

    ctrl.follow(VIBEST_TOO_OLD, "0.0.9")
    ctrl.follow(VIBEST_TOO_OLD, "0.0.9")
    expect(opened).toEqual(["dlg-1"])

    ctrl.openNow(VIBEST_TOO_OLD, "0.0.9")
    expect(closed).toEqual(["dlg-1"])
    expect(opened).toEqual(["dlg-1", "dlg-2"])
  })
})
