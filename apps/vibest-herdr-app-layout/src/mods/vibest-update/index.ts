import { type AsyncContext, type Context, type Element, type FocusHandle, View } from "gpui-kit"
import { checking, closeOverlay, exec, props, setShared } from "herdr"

import { LAYOUT_VERSION } from "../../shared/layout-version.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { thisComputer } from "../../shared/this-computer.ts"
import { SharedVibestState } from "../../shared/vibest-source.ts"
import { runVibestUpdate, UPGRADE_COMMAND, updateTitle, vibestUpdateOffer } from "../../shared/vibest-update.ts"
import { SIGNAL } from "../../shared/view-state-slots.ts"
import { viewState } from "../../shared/view-state.ts"
import { updateDialogView } from "./view.ts"

const WAIT_RECONNECT_MS = 15_000

interface UpdateProps {
  readonly overlay?: string
  readonly token?: string
}

type Step = "idle" | "running" | "waiting" | "failed"

const given = (): UpdateProps => props() ?? {}

export default class VibestUpdateDialog extends View {
  feed: SharedVibestState
  handle: FocusHandle
  cx: AsyncContext
  step: Step = "idle"
  failure: string | null = null
  copied = false
  lastCanWait = false
  finished = false

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.feed = new SharedVibestState()
    this.handle = cx.focus_handle()
    this.cx = cx
    this.step = "idle"
    this.failure = null
    this.copied = false
    this.lastCanWait = false
    this.finished = false

    const { overlay, token } = given()

    if (overlay) {
      setShared(SIGNAL.vibestUpdateOpen, token ?? "open")
      this.handle.focus()
    }
  }

  close(): void {
    const { token } = given()

    setShared(SIGNAL.vibestUpdateOpen, null)
    setShared(SIGNAL.vibestUpdateRunning, null)

    if (token && !this.finished && this.lastCanWait && this.step !== "running" && this.step !== "waiting") {
      setShared(SIGNAL.vibestUpdatePutOff, token)
    }

    this.handle.release()
  }

  dismiss(putOff: boolean): void {
    const { overlay, token } = given()

    if (putOff && token) setShared(SIGNAL.vibestUpdatePutOff, token)

    this.finished = !putOff

    if (overlay) closeOverlay(overlay)
  }

  copy(cx: Context): void {
    cx.write_to_clipboard(UPGRADE_COMMAND)
    this.copied = true
    cx.notify()
  }

  begin(cx: Context): void {
    if (this.step === "running" || this.step === "waiting") return

    const { token } = given()

    this.step = "running"
    this.failure = null
    this.copied = false

    if (token) setShared(SIGNAL.vibestUpdateRunning, token)

    cx.notify()

    this.cx.spawn(async (task) => {
      const result = await runVibestUpdate(exec, LAYOUT_VERSION)

      if (!result.ok) {
        this.step = "failed"
        this.failure = result.reason ?? ""
        setShared(SIGNAL.vibestUpdateRunning, null)
        task.notify()

        return
      }

      this.step = "waiting"
      task.notify()
      task.timer.after(WAIT_RECONNECT_MS, (later) => {
        if (this.step !== "waiting") return

        const state = this.feed.state
        const offer = vibestUpdateOffer(state.note, viewState.vibestdVersion.get(), LAYOUT_VERSION, false)

        setShared(SIGNAL.vibestUpdateRunning, null)

        if (!offer.shown && state.note === "") {
          this.dismiss(false)
        } else if (state.note === "") {
          this.step = "idle"
          later.notify()
        } else {
          this.step = "failed"
          this.failure = "Vibest did not reconnect"
          later.notify()
        }
      })
    })
  }

  render(): Element {
    const t = themeColors()
    const state = this.feed.state
    const version = viewState.vibestdVersion.get()
    const offer = vibestUpdateOffer(state.note, version, LAYOUT_VERSION, false)
    const running = this.step === "running" || this.step === "waiting"

    if (!running) this.lastCanWait = offer.canWait

    if (!checking() && this.step === "waiting" && state.note === "" && !offer.shown) {
      setShared(SIGNAL.vibestUpdateRunning, null)
      this.dismiss(false)
    } else if (!checking() && !running && !offer.shown && this.step !== "failed") {
      this.dismiss(false)
    }

    return updateDialogView(t, {
      handle: this.handle,
      title: updateTitle(thisComputer()),
      canWait: running ? false : offer.canWait,
      running,
      failure: this.step === "failed" ? (this.failure ?? "") : null,
      copied: this.copied,
      onUpdate: (cx) => this.begin(cx),
      onLater: () => this.dismiss(true),
      onCopy: (cx) => this.copy(cx),
    })
  }
}
