import type { ProjectGroup } from "@vibest/state/project-groups"
import type { VibestState } from "@vibest/state/vibest-model"
import type { AsyncContext } from "gpui-kit"
import { closeOverlay, openOverlay } from "herdr"

import { firstStartNow, inTheMiddle, lastUsedProject } from "../../shared/first-start-now.ts"
import { newTop, openProject } from "../../shared/session-ui.ts"
import { DIALOG_WIDTH } from "../../shared/tokens.ts"
import { everTalked } from "../../shared/vibest-source.ts"
import { FirstPopup } from "./first-popup.ts"

const POPUP_WIDTH = DIALOG_WIDTH

export class FirstStartFollower {
  private readonly popup: FirstPopup
  private opened = false
  private openedBefore = false

  constructor(readonly cx: AsyncContext) {
    this.popup = new FirstPopup({
      open: () => openOverlay({ mod: "vibest-first-start", kind: "dialog", modal: true, width: POPUP_WIDTH }),
      close: closeOverlay,
      askTalked: (answered) => {
        cx.spawn(async (task) => {
          answered(await everTalked().catch((): null => null))
          task.notify()
        })
      },
    })
  }

  suspend(): void {
    this.popup.suspend()
  }

  follow(groups: readonly ProjectGroup[], state: VibestState): void {
    const middle = inTheMiddle()

    if (this.popup.over && middle === "terminal") {
      this.opened = false

      return
    }

    const start = firstStartNow(state, middle, { talked: this.popup.talked })

    this.popup.follow(start)

    if (start.page !== "last-project") {
      this.opened = false

      return
    }

    const group = lastUsedProject(groups)

    if (this.opened || !group || !this.popup.answered) return

    this.opened = true

    if (this.popup.covers && !this.openedBefore) newTop(group, false, undefined, undefined, true)
    else openProject(group, this.cx)

    this.openedBefore = true
  }
}
