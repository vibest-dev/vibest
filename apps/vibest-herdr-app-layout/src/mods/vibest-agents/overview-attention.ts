import { oneLine } from "@vibest/state/attention"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { isDisconnected, sessionKey, type VibestState } from "@vibest/state/vibest-model"
import { type AsyncContext, type Element } from "gpui-kit"
import { checking } from "herdr"

import { answerFor, askKey } from "../../shared/attention-selection.ts"
import { sectionLabel } from "../../shared/card.ts"
import type { HubView } from "../../shared/hub-data.ts"
import { memberKeyOf } from "../../shared/project-selection.ts"
import { readLinkedAsker, sendAttentionAnswer } from "../../shared/question-model.ts"
import { dismissOrResolveButton, waitRow } from "../../shared/question-pane.ts"
import { projectClosedKey, projectQuestionKey, toggleProjectQuestion } from "../../shared/question-signal.ts"
import { takeOverviewAttention } from "../../shared/session-ui.ts"
import { asks } from "../../shared/shared-asks.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { viewState } from "../../shared/view-state.ts"

const hubData = (): HubView | null => {
  const stored = viewState.hub.get()

  return stored === null ? null : { ...stored, revision: stored.revision ?? 0, attention: viewState.attention.get() }
}

export interface RenderedOverviewAttention {
  readonly elements: readonly Element[]
  readonly headingOffset: number | null
  readonly shouldScrollSection: boolean
}

export class OverviewAttention {
  hovered: string | null = null
  private scrollRequested = false

  constructor(private readonly cx: AsyncContext) {
    if (!checking()) {
      cx.spawn(async (task) => {
        for (;;) {
          await asks.changed()
          task.notify()
        }
      })
    }
  }

  close(): void {}

  leave(): void {
    this.scrollRequested = false
  }

  takeSectionScroll(): boolean {
    if (!this.scrollRequested) return false

    this.scrollRequested = false

    return true
  }

  render(
    t: Theme,
    state: VibestState,
    group: ProjectGroup | undefined,
    now: number,
    visible: boolean,
  ): RenderedOverviewAttention {
    const empty: RenderedOverviewAttention = { elements: [], headingOffset: null, shouldScrollSection: false }

    if (!group || !visible) {
      this.leave()

      return empty
    }

    const data = hubData()

    if (data === null) return empty

    if (!checking() && takeOverviewAttention()) this.scrollRequested = true

    const members = new Set(group.members.map(memberKeyOf))

    const here = ({ environmentId, projectId }: { readonly environmentId: string; readonly projectId: string }) =>
      members.has(`${environmentId}:${projectId}`)

    const open = asks.questions.rows(state, data, this.cx, here)
    const openHere = open.filter(here).sort((a, b) => b.updatedAt - a.updatedAt)

    if (openHere.length === 0) return empty

    const openKey = projectQuestionKey(group.key)
    const closedKey = projectClosedKey(group.key)
    const title = `${openHere.length} waiting for you`
    const elements: Element[] = [sectionLabel(title, t.blocked)]

    for (const item of openHere) {
      const key = askKey(item)
      const isOpen = openKey === key
      const closed = closedKey === key
      const disconnected = isDisconnected(state, item.environmentId)
      const busy = asks.busy.has(key)

      const id = "agent" in item ? `${sessionKey(item.agent.session)}-${item.requestId ?? "wait"}` : item.attentionId

      const info = "agent" in item ? null : answerFor(group, item, disconnected)
      const liveAsker = "agent" in item ? item.agent.session : (info?.context ?? null)

      const asker =
        liveAsker ?? (!("agent" in item) && info?.canAnswer ? readLinkedAsker(this.cx, item, disconnected) : null)

      const draft = "agent" in item ? asks.questions.drafts.get(key) : undefined
      const request = draft?.request
      const agentForm = request && "fields" in request ? request : null
      const summary = oneLine("agent" in item ? (agentForm?.title ?? item.summary) : item.summary)
      const status = disconnected ? "disconnected" : closed ? "closed elsewhere" : null

      const resolveBtn =
        !("agent" in item) && !closed && !disconnected && !busy && (isOpen || this.hovered === key)
          ? dismissOrResolveButton(t, item, (cx) => {
              sendAttentionAnswer(this.cx, item, null)
              cx.notify()
            })
          : null

      elements.push(
        waitRow(t, {
          id,
          summary,
          harness: asker?.harness ?? null,
          sender: null,
          status,
          updatedAt: item.updatedAt,
          now,
          selected: isOpen,
          muted: disconnected || closed,
          resolveButton: resolveBtn,
          onHover: (over, cx) => {
            this.hovered = over ? key : this.hovered === key ? null : this.hovered
            cx.notify()
          },
          onPress: (cx) => {
            toggleProjectQuestion(group.key, key)

            if ("agent" in item) asks.questions.retry(item.agent.session)

            cx.notify()
          },
        }),
      )
    }

    return { elements, headingOffset: 0, shouldScrollSection: this.takeSectionScroll() }
  }
}
