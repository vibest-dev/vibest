import type { ProjectGroup } from "@vibest/state/project-groups"
import type { AsyncContext } from "gpui-kit"
import { openOverlay } from "herdr"

import { firstStartNow, lastUsedProject } from "../../shared/first-start-now.ts"
import { openProject } from "../../shared/session-ui.ts"
import { everTalked } from "../../shared/vibest-source.ts"

const POPUP_WIDTH = 480

export class FirstStartFollower {
  private talked: boolean | null = null
  private asked = false
  private welcomed = false
  private opened = false

  constructor(readonly cx: AsyncContext) {}

  follow(groups: readonly ProjectGroup[]): void {
    const { vibest, popup, page } = firstStartNow({ talked: this.talked })

    if (vibest === "ready" && !this.asked) this.ask()

    if (popup && !this.welcomed && page !== "last-project") {
      this.welcomed = true
      openOverlay({ mod: "vibest-first-start", kind: "dialog", modal: true, width: POPUP_WIDTH })
    }

    if (page !== "last-project") {
      this.opened = false

      return
    }

    const group = lastUsedProject(groups)

    if (this.opened || !group) return

    this.opened = true
    openProject(group, this.cx)
  }

  private ask(): void {
    this.asked = true
    this.cx.spawn(async (task) => {
      this.talked = await everTalked().catch((): null => null)
      task.notify()
    })
  }
}
