import { projectGroups } from "@vibest/view-model/project-groups"
import {
  type AsyncContext,
  type Context,
  type Element,
  type FocusHandle,
  type KeyEvent,
  type Modifiers,
  View,
} from "gpui-kit"
import { checking, closeOverlay, props, spaces } from "herdr"

import { isProjectSpace } from "../../shared/project-space.ts"
import { currentPlace } from "../../shared/session-ui.ts"
import { switcherClosed, switcherSteps } from "../../shared/switcher-signal.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { SharedVibestState } from "../../shared/vibest-source.ts"
import { viewState } from "../../shared/view-state.ts"
import { firstPick, releaseAction, stepPick, type SwitcherCard, switcherCards } from "./switcher-cards.ts"
import { type SwitcherUi, switcherView } from "./view.ts"

interface SwitcherProps {
  readonly overlay?: string
  readonly back?: boolean
}

const SHOW_AFTER_MS = 300

const given = (): SwitcherProps => props() ?? {}

export default class Switcher extends View implements SwitcherUi {
  handle: FocusHandle
  cards: readonly SwitcherCard[]
  pick: number
  steps: number
  width: number
  done: boolean
  shown: boolean
  windowWasActive: boolean
  leftWindow: boolean

  init(_props: Record<string, never>, cx: AsyncContext): void {
    const feed = new SharedVibestState()
    const opened = given()
    const groups = projectGroups(feed.state)

    this.handle = cx.focus_handle()
    this.cards = switcherCards(
      groups,
      spaces().filter((s) => !isProjectSpace(s.id)),
      [...viewState.recentPlaces.get(), ...viewState.recentProjects.get()],
      feed.replies,
    )
    this.pick = firstPick(
      this.cards.map((card) => card.key),
      currentPlace(groups),
      opened.back === true,
    )
    this.steps = switcherSteps()
    this.width = window.viewport_size().width
    this.done = false
    this.shown = false
    this.windowWasActive = false
    this.leftWindow = false

    if (checking()) return

    this.handle.focus()
    cx.timer.after(SHOW_AFTER_MS, (later) => this.show(later))
    cx.timer.after(32, (later) => this.releaseIfUnfocused(later))
  }

  close(): void {
    if (this.done) return

    this.done = true
    switcherClosed(null)
  }

  releaseIfUnfocused(cx: AsyncContext): void {
    if (this.done) return

    this.apply(true)

    if (!this.done) cx.timer.after(32, (later) => this.releaseIfUnfocused(later))
  }

  apply(control: boolean): void {
    const active = window.is_window_active()
    const action = releaseAction(control, active, this.windowWasActive, this.leftWindow)

    if (active) this.windowWasActive = true

    if (action === "dismiss") {
      this.leftWindow = true
      this.finish(false)
    } else if (action === "commit") this.finish(true)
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

  show(cx: Context): void {
    this.shown = true
    cx.notify()
  }

  step(by: number, cx: Context): void {
    this.pick = stepPick(this.pick, this.cards.length, by)
    this.show(cx)
  }

  keyDown(e: KeyEvent, cx: Context): void {
    if (e.key === "escape") return this.finish(false)

    if (e.key === "enter") return this.finish(true)

    if (e.key === "tab") this.step(e.modifiers.shift ? -1 : 1, cx)
  }

  release(held: Modifiers): void {
    this.apply(held.control)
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
    this.shown = true
  }

  render(): Element {
    this.followSteps()

    return switcherView(themeColors(), this)
  }
}
