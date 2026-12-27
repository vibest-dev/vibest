import { type Errand, isBusy, stillUnderWay, type UnderWay, workerOf } from "@vibest/state/finish"
import { sameSession, type VibestSession, type VibestState } from "@vibest/state/vibest-model"
import type { AsyncContext } from "gpui-kit"
import { notify } from "herdr"

import { panelProject } from "./project-selection.ts"
import { showSession, startWithTask } from "./session-ui.ts"
import { sendMessage } from "./vibest-source.ts"
import type { worktreePlace } from "./worktree-place.ts"

export const ASKED = "The agent is at it…"

export interface ErrandPlace {
  readonly place: NonNullable<ReturnType<typeof worktreePlace>>
  readonly worktrees: readonly string[]
  readonly folder: string | null
}

export class Errands {
  private underWay: readonly UnderWay[] = []

  isUnderWay(errand: Errand): boolean {
    return this.underWay.some((each) => each.about === errand.about)
  }

  someEnded(state: VibestState): boolean {
    const before = this.underWay.length

    this.underWay = stillUnderWay(this.underWay, state.sessions)

    return this.underWay.length < before
  }

  worker(state: VibestState, { place, worktrees, folder }: ErrandPlace): VibestSession | null {
    const sessions = panelProject(state).chosen?.group.sessions ?? []
    const shown = sessions.filter((each) => place.session && sameSession(each.session, place.session))

    return folder === null ? null : workerOf([...shown, ...sessions], place.environmentId, worktrees, folder)
  }

  ask(
    errand: Errand,
    state: VibestState,
    where: ErrandPlace,
    cx: AsyncContext,
    done: (went: boolean) => void = () => {},
  ): void {
    const { chosen } = panelProject(state)

    if (chosen === null) {
      done(false)

      return
    }

    const worker = this.worker(state, where)

    if (worker === null) {
      startWithTask(chosen.group, { name: errand.name, words: errand.task }, where.place.environmentId)
      done(false)

      return
    }

    const { session } = worker

    showSession(worker, chosen.group)
    this.underWay = [
      ...this.underWay.filter((each) => each.about !== errand.about),
      { about: errand.about, session, begun: isBusy(state.sessions, session) },
    ]
    cx.spawn(async (task) => {
      try {
        await sendMessage(session, errand.words)
        done(true)
      } catch {
        done(false)
        this.underWay = this.underWay.filter((each) => !sameSession(each.session, session))
        notify({ title: "Couldn't ask the agent", level: "error" })
      }

      task.notify()
    })
  }
}
