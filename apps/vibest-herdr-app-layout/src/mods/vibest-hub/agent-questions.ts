import { type AgentQuestion, waiting } from "@vibest/state/asked"
import { isAsking, type VibestAttention } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { sessionKey, type VibestState } from "@vibest/state/vibest-model"
import { h_flex, Scrollbar, TextView, v_flex } from "gpui-base"
import { type AsyncContext, div, type Element } from "gpui-kit"
import { checking, shared, window } from "herdr"

import { actionPill } from "../../shared/card.ts"
import { harnessTitle, harnessVisual } from "../../shared/harness-visual.ts"
import { openSessionOrStart } from "../../shared/session-ui.ts"
import { BODY, META, SECTION } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { CARD_INSET_X, INLINE_GAP, raisedSurface, SECTION_GAP } from "../../shared/tokens.ts"
import { REQUESTS_CHANGED } from "../../shared/vibest-feed.ts"
import { sessionRequests } from "../../shared/vibest-source.ts"

interface QuestionRead {
  request?: Awaited<ReturnType<typeof sessionRequests>>[number]
}

export class AgentQuestions {
  revision = ""
  requests = new Map<string, QuestionRead>()

  rows(state: VibestState, attention: readonly VibestAttention[], cx: AsyncContext) {
    const revision = String(shared(REQUESTS_CHANGED) ?? "")

    if (revision !== this.revision || state.note) this.requests.clear()
    this.revision = revision
    const live = new Set<string>()

    const rows = waiting(state, attention, (key, agent) => {
      live.add(key)
      const known = this.requests.get(key)

      if (known || checking() || !window()?.visible || state.note) return known?.request?.asked
      const pending: QuestionRead = {}
      this.requests.set(key, pending)
      cx.spawn(async (task) => {
        const requests = await sessionRequests(agent.session).catch((): null => null)

        if (requests?.[0]) pending.request = requests[0]
        task.notify()
      })

      return undefined
    })

    for (const key of this.requests.keys()) {
      if (!live.has(key)) this.requests.delete(key)
    }

    return rows
  }
}

export const scrolledDetail = (id: string, content: Element): Element =>
  v_flex()
    .relative()
    .flex_1()
    .min_h(0)
    .child(v_flex().id(id).size_full().overflow_y_scroll().child(content))
    .child(Scrollbar.vertical(id).mode("always").absolute().inset_0())

export const agentDetail = (
  t: Theme,
  group: ProjectGroup | null,
  { agent, summary, facts, more }: AgentQuestion,
): Element => {
  const { session } = agent
  const key = sessionKey(session)

  return raisedSurface(t, v_flex().flex_1().min_w(0).h_full())
    .p(CARD_INSET_X * 2)
    .gap(SECTION_GAP)
    .child(
      scrolledDetail(
        "attention-detail-" + key,
        v_flex()
          .flex_none()
          .gap(SECTION_GAP)
          .child(div().text_size(SECTION).font_semibold().text_color(t.foreground).child(summary))
          .child(
            div()
              .text_size(META)
              .text_color(t.muted)
              .child(harnessTitle(session.title, harnessVisual(session.harness, []))),
          )
          .children(facts.map((fact) => div().text_size(BODY).text_color(t.foreground).child(fact)))
          .when(more !== null, (el) =>
            el.child(
              div()
                .text_size(BODY)
                .text_color(t.foreground)
                .child(
                  TextView.markdown("attention-asked-" + key, more!)
                    .raw_html(false)
                    .selectable(true),
                ),
            ),
          ),
      ),
    )
    .child(
      h_flex()
        .flex_none()
        .gap(INLINE_GAP)
        .items_center()
        .child(
          div()
            .flex_1()
            .text_size(BODY)
            .text_color(t.muted)
            .child(isAsking(agent) ? "Answer in the session." : "Go on in the session."),
        )
        .child(
          actionPill(
            t,
            "attention-answer-open-" + key,
            "Open session",
            "Open session",
            false,
            !group || !agent.address,
            (cx) =>
              openSessionOrStart(group!, { session: agent, environmentId: session.environmentId, fresh: false }, cx),
          ),
        ),
    )
}
