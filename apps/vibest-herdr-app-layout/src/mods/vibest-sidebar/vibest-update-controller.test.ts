import { NOT_CONNECTED, VIBEST_TOO_OLD } from "@vibest/state/vibest-model"
import { RECONNECTING } from "@vibest/state/watch-state"
import { describe, expect, it } from "vitest"

import {
  VibestUpdateDialogState,
  type VibestUpdateExec,
  type VibestUpdateStatus,
  type VibestUpdateStore,
} from "../../shared/vibest-update.ts"
import { FirstPopup } from "./first-popup.ts"
import { VibestUpdateController } from "./vibest-update-controller.ts"

const setup = (
  layoutVersion: string | undefined = "0.0.11",
  exec: VibestUpdateExec = async () => ({ code: 0, stdout: "", stderr: "" }),
) => {
  let saved: VibestUpdateStatus | null = null
  let next = 1
  let feed = { note: "", version: "0.0.10" }
  const opened: string[] = []
  const closed: string[] = []
  const timers: Array<() => void> = []
  let activeDialog: { id: string; state: VibestUpdateDialogState } | null = null
  let execImpl = exec

  const store: VibestUpdateStore = {
    read: () => saved,
    write: (status) => {
      saved = status
    },
  }

  const closeOverlay = (id: string) => {
    closed.push(id)

    if (activeDialog?.id === id) {
      const target = activeDialog

      activeDialog = null
      target.state.unmount()
    }
  }

  const ctrl = new VibestUpdateController({
    token: "launch-1",
    layoutVersion,
    store,
    open: () => {
      const id = `dlg-${next++}`

      opened.push(id)

      const state = new VibestUpdateDialogState({
        token: "launch-1",
        layoutVersion,
        store,
        exec: (command, args, options) => execImpl(command, args, options),
        homeDir: async () => "/tmp/vibest-home",
        currentFeed: () => feed,
        closeOverlay: () => closeOverlay(id),
        notify: () => undefined,
        after: (_ms, then) => void timers.push(then),
      })

      activeDialog = { id, state }
      state.mount()
      state.sync(feed.note, feed.version, true)

      return id
    },
    close: closeOverlay,
  })

  const step = (note: string, version: string) => {
    feed = { note, version }
    ctrl.follow(note, version)

    return activeDialog ? activeDialog.state.sync(note, version, true) : null
  }

  return {
    ctrl,
    opened,
    closed,
    timers,
    dialog: () => activeDialog?.state ?? null,
    pressEsc: () => {
      if (activeDialog) closeOverlay(activeDialog.id)
    },
    setExec: (fn: VibestUpdateExec) => {
      execImpl = fn
    },
    step,
  }
}

describe("VibestUpdateController and VibestUpdateDialogState", () => {
  it("opens once for an older vibestd and stays closed after Later until a new launch", () => {
    const env = setup("0.0.11")

    const shown = env.step("", "0.0.10")

    expect(env.opened).toEqual(["dlg-1"])
    expect(shown).toMatchObject({ canWait: true, running: false, failure: null })

    env.step("", "0.0.10")
    expect(env.opened).toEqual(["dlg-1"])

    env.dialog()!.dismiss(true)
    expect(env.closed).toEqual(["dlg-1"])
    expect(env.ctrl.active).toBe(false)

    env.step("", "0.0.10")
    expect(env.opened).toEqual(["dlg-1"])
    expect(env.dialog()).toBeNull()
  })

  it("keeps a failed restart message on screen across disconnects and old reconnects until closed, retried, or current", async () => {
    let calls = 0

    const env = setup("0.0.11", async (_command, args) => {
      calls += 1
      const line = args.at(-1)!

      if (line.includes("server start")) return { code: 1, stdout: "", stderr: "Error: port already in use\n" }

      return { code: 0, stdout: "", stderr: "" }
    })

    env.step("", "0.0.10")
    const running = env.dialog()!.begin()

    env.step(RECONNECTING, "0.0.10")
    expect(env.dialog()).not.toBeNull()
    expect(env.ctrl.active).toBe(true)

    await running
    expect(calls).toBe(2)

    const disconnected = env.step(NOT_CONNECTED, "0.0.10")

    expect(env.closed).toEqual([])
    expect(disconnected).toMatchObject({ canWait: true, running: false, failure: "port already in use" })

    const stillOld = env.step("", "0.0.10")

    expect(env.opened).toEqual(["dlg-1"])
    expect(stillOld).toMatchObject({ canWait: true, running: false, failure: "port already in use" })

    const current = env.step("", "0.0.11")

    expect(current).toBeNull()
    expect(env.closed).toEqual(["dlg-1"])
    expect(env.ctrl.active).toBe(false)

    env.step("", "0.0.10")
    expect(env.opened).toEqual(["dlg-1", "dlg-2"])
  })

  it("keeps a reconnect-timeout failure on screen until the person tries again or closes it", async () => {
    const env = setup("0.0.11")

    env.step("", "0.0.10")
    await env.dialog()!.begin()

    env.step(NOT_CONNECTED, "0.0.10")
    expect(env.dialog()!.step).toBe("waiting")
    expect(env.timers).toHaveLength(1)

    env.timers.shift()!()
    const afterTimeout = env.step(NOT_CONNECTED, "0.0.10")

    expect(env.closed).toEqual([])
    expect(afterTimeout).toMatchObject({ canWait: true, running: false, failure: "Vibest did not reconnect" })

    const reconnectedOld = env.step("", "0.0.10")

    expect(env.opened).toEqual(["dlg-1"])
    expect(reconnectedOld).toMatchObject({ canWait: true, running: false, failure: "Vibest did not reconnect" })

    env.setExec(async () => ({ code: 0, stdout: "", stderr: "" }))
    const retry = env.dialog()!.begin()

    expect(env.dialog()!.step).toBe("running")
    expect(env.dialog()!.failure).toBeNull()
    await retry

    env.step("", "0.0.11")
    expect(env.closed).toEqual(["dlg-1"])
  })

  it("keeps a refused failure open with no Later, does not fight Esc, and reopens with openNow", async () => {
    const env = setup("0.0.11", async () => ({ code: 1, stdout: "", stderr: "UpgradeFailed: offline\n" }))

    const shown = env.step(VIBEST_TOO_OLD, "0.0.9")

    expect(shown).toMatchObject({ canWait: false, running: false, failure: null })

    await env.dialog()!.begin()
    const failed = env.step(NOT_CONNECTED, "0.0.9")

    expect(failed).toMatchObject({ canWait: false, running: false, failure: "offline" })

    env.pressEsc()
    expect(env.ctrl.active).toBe(false)
    env.step(VIBEST_TOO_OLD, "0.0.9")
    expect(env.opened).toEqual(["dlg-1"])

    env.ctrl.openNow(VIBEST_TOO_OLD, "0.0.9")
    expect(env.opened).toEqual(["dlg-1", "dlg-2"])
    expect(env.ctrl.active).toBe(true)
  })

  it("closes an already-open Welcome popup when the update dialog opens and lets Welcome return afterward", () => {
    const env = setup("0.0.11")
    const welcomeCalls: string[] = []

    const welcome = new FirstPopup({
      open: () => {
        welcomeCalls.push("open")

        return "w1"
      },
      close: (id) => void welcomeCalls.push(`close ${id}`),
      askTalked: (answered) => answered(false),
    })

    welcome.follow({ vibest: "stopped", popup: true, page: "stopped" })
    expect(welcomeCalls).toEqual(["open"])

    env.step("", "0.0.10")
    expect(env.ctrl.active).toBe(true)
    welcome.suspend()
    expect(welcomeCalls).toEqual(["open", "close w1"])

    env.dialog()!.dismiss(true)
    expect(env.ctrl.active).toBe(false)

    welcome.follow({ vibest: "ready", popup: true, page: "folder" })
    expect(welcomeCalls).toEqual(["open", "close w1", "open"])
  })
})
