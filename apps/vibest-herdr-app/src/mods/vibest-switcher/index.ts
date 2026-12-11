import {
  type AsyncContext,
  type Context,
  type Element,
  type FocusHandle,
  type KeyEvent,
  type Modifiers,
  View,
} from "gpui-kit"
import { checking, closeOverlay, props } from "herdr"

import { projectGroups } from "../../shared/project-groups.ts"
import { switcherClosed, switcherSteps } from "../../shared/switcher-signal.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { SharedVibestState } from "../../shared/vibest-source.ts"
import { viewState } from "../../shared/view-state.ts"
import { firstPick, stepPick, type SwitcherCard, switcherCards } from "./switcher-cards.ts"
import { type SwitcherUi, switcherView } from "./view.ts"

interface SwitcherProps {
  readonly overlay?: string
  readonly onProject?: boolean
  readonly back?: boolean
}

const given = (): SwitcherProps => props() ?? {}

export default class Switcher extends View implements SwitcherUi {
  handle: FocusHandle
  cards: readonly SwitcherCard[]
  pick: number
  steps: number
  width: number
  done: boolean
  windowWasActive: boolean

  init(_props: Record<string, never>, cx: AsyncContext): void {
    const feed = new SharedVibestState()
    const opened = given()

    this.handle = cx.focus_handle()
    this.cards = switcherCards(projectGroups(feed.state), viewState.recentProjects.get(), feed.replies)
    this.pick = firstPick(this.cards.length, opened.onProject === true, opened.back === true)
    this.steps = switcherSteps()
    this.width = window.viewport_size().width
    this.done = false
    this.windowWasActive = false

    if (!checking()) {
      this.handle.focus()
      cx.timer.after(200, (later) => this.releaseIfUnfocused(later))
    }
  }

  close(): void {
    if (this.done) return

    this.done = true
    switcherClosed(null)
  }

  releaseIfUnfocused(cx: AsyncContext): void {
    if (this.done) return

    const active = window.is_window_active()

    if (active) this.windowWasActive = true
    else if (this.windowWasActive) {
      this.finish(false)

      return
    }

    cx.timer.after(200, (later) => this.releaseIfUnfocused(later))
  }

  finish(open: boolean): void {
    if (this.done) return

    this.done = true
    switcherClosed(open ? (this.cards[this.pick]?.key ?? null) : null)

    const overlay = given().overlay

    if (overlay) closeOverlay(overlay)
  }

  choose(index: number): void {
    this.pick = index
    this.finish(true)
  }

  step(by: number, cx: Context): void {
    this.pick = stepPick(this.pick, this.cards.length, by)
    cx.notify()
  }

  keyDown(e: KeyEvent, cx: Context): void {
    if (e.key === "escape") return this.finish(false)

    if (e.key === "enter") return this.finish(true)

    if (e.key === "tab") this.step(e.modifiers.shift ? -1 : 1, cx)
  }

  modifiers(held: Modifiers): void {
    if (!held.control) this.finish(true)
  }

  resize(width: number, cx: Context): void {
    if (width === this.width) return

    this.width = width
    cx.notify()
  }

  followSteps(): void {
    const steps = switcherSteps()

    if (steps === this.steps) return

    this.pick = stepPick(this.pick, this.cards.length, steps - this.steps)
    this.steps = steps
  }

  render(): Element {
    this.followSteps()

    return switcherView(themeColors(), this)
  }
}
