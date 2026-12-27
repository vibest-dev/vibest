import { type AgentQuestion, type OpenRequest, type Request, waiting } from "@vibest/state/asked"
import { ago, fenced } from "@vibest/state/automations"
import { isAsking } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { sessionKey, type VibestState } from "@vibest/state/vibest-model"
import { h_flex, Scrollbar, Textarea, TextareaState, TextView, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element } from "gpui-kit"
import { checking, window } from "herdr"

import { actionPill } from "../../shared/card.ts"
import { button } from "../../shared/controls.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import type { HubData } from "../../shared/hub-data.ts"
import { openSessionOrStart } from "../../shared/session-ui.ts"
import { BODY, META, SECTION } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { CARD_INSET_X, CONTROL_INSET_X, INLINE_GAP, RADIUS, raisedSurface, SECTION_GAP } from "../../shared/tokens.ts"
import { answerSession, type SessionAnswer, sessionRequests } from "../../shared/vibest-source.ts"
import { mark } from "./attention-card.ts"
import { askKey } from "./attention-selection.ts"
import { fieldsOfRequest, INSTEAD, offers, QuestionAnswer, takesWords } from "./question-answer.ts"

class Draft extends QuestionAnswer {
  readonly inputs = new Map<string, TextareaState>()

  constructor(ref: OpenRequest, request: Request) {
    super(ref, request)

    for (const field of fieldsOfRequest(request)) {
      if (field.hidden || !takesWords(field)) continue

      const placeholder =
        (field.type === "string" && field.placeholder) ||
        (field.options ? "Other…" : field.key === "message" ? INSTEAD : "Your answer")

      const input = TextareaState.new({ value: this.words.get(field.key) ?? "", placeholder })
      input.on("change", (_, cx) => {
        this.write(field, input.value())
        cx.notify()
      })
      this.inputs.set(field.key, input)
    }
  }

  release(): void {
    for (const input of this.inputs.values()) input.release()
  }
}

export class AgentQuestions {
  drafts = new Map<string, Draft | null>()

  rows(state: VibestState, data: HubData, cx: AsyncContext) {
    const reads = new Map<string, OpenRequest[]>()

    const rows = waiting(state, data.attention, data.requests, (ref) => {
      const key = askKey(ref)

      if (!this.drafts.has(key) && !checking() && window()?.visible && !state.note) {
        this.drafts.set(key, null)
        const session = sessionKey(ref)
        const group = reads.get(session)

        if (group) group.push(ref)
        else reads.set(session, [ref])
      }

      return this.drafts.get(key)?.request
    })

    for (const refs of reads.values()) {
      cx.spawn(async (task) => {
        const requests = await sessionRequests(refs[0]).catch((): [] => [])

        for (const ref of refs) {
          const request = requests.find((each) => each.id === ref.requestId)
          const key = askKey(ref)

          if (request && this.drafts.get(key) === null) this.drafts.set(key, new Draft(ref, request))
        }

        task.notify()
      })
    }

    return rows
  }

  forget(keep: ReadonlySet<string>): void {
    for (const [key, draft] of this.drafts) {
      if (keep.has(key)) continue
      draft?.release()
      this.drafts.delete(key)
    }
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
  item: AgentQuestion,
  draft: Draft | null | undefined,
  kept: boolean,
  offline: boolean,
  tasks: AsyncContext,
): Element => {
  const { agent, summary, facts, updatedAt } = item
  const { session } = agent
  const key = askKey(item)
  const request = draft?.request
  const form = request && "fields" in request ? request : null
  const subagent = form ? form.metadata.subagent : request && "subagent" in request ? request.subagent : null
  const more = form ? form.description : item.more
  const closed = draft?.status === "closed" || (kept && draft?.status !== "sending")
  const disabled = closed || offline || draft?.status !== "open"
  const text = (value: string) => div().text_size(BODY).text_color(t.foreground).child(value)
  const small = (value: string) => div().text_size(META).text_color(t.muted).child(value)

  const who = [session.title, subagent, harnessVisual(session.harness, []).label, ago(updatedAt, Date.now())].filter(
    Boolean,
  )

  const content = v_flex()
    .flex_none()
    .gap(SECTION_GAP * 2)
    .child(small(who.join(" · ")))
    .child(
      div()
        .text_size(SECTION)
        .font_semibold()
        .text_color(t.foreground)
        .child(form?.title ?? summary),
    )
    .when(!!more, (el) =>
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
    )
    .children(facts.map(text))

  const dock = v_flex().flex_none().gap(INLINE_GAP)
  const actions = h_flex().flex_wrap().gap(INLINE_GAP).items_center()

  if (draft) {
    const send = (payload: SessionAnswer, cx: Context) => {
      tasks.spawn(async (task) => {
        await draft.send(payload, answerSession)
        task.notify()
      })
      cx.notify()
    }

    const { answer, fields, missing } = draft.form

    for (const field of fields) {
      const id = `${key}-${field.key}`
      const input = draft.inputs.get(field.key)
      const section = v_flex().gap(INLINE_GAP)

      if (field.title) section.child(small(field.title))

      if (field.description) section.child(text(field.description))

      for (const [i, option] of (field.options ?? []).entries()) {
        const on = draft.choices.get(field.key)?.includes(option.value) ?? false
        const single = field.type === "string"
        section.child(
          button(`${id}-${i}`, option.label)
            .role(single ? "radio_button" : "check_box")
            .checked(on)
            .disabled(disabled)
            .items_center()
            .gap(INLINE_GAP)
            .when(!disabled, (el) =>
              el.cursor_pointer().on_click((_, cx) => {
                draft.choose(field, option.value)

                if (single) input?.set_value("")
                cx.notify()
              }),
            )
            .child(mark(t, single, on))
            .child(
              v_flex()
                .flex_1()
                .min_w(0)
                .child(text(option.label))
                .when(!!option.description, (el) => el.child(small(option.description!))),
            ),
        )
      }

      if (input) {
        const words = draft.words.get(field.key)

        if (closed) {
          if (words) section.child(TextView.markdown(`${id}-draft`, fenced(words)).raw_html(false).selectable(true))
        } else
          section.child(
            div()
              .rounded(RADIUS)
              .border(1)
              .border_color(t.input)
              .bg(t.background)
              .p(CONTROL_INSET_X)
              .h(64)
              .text_size(BODY)
              .text_color(t.foreground)
              .child(Textarea.new(input).size_full().disabled(disabled)),
          )
      }

      if (form || closed) content.child(section)
      else dock.child(section)
    }

    if (closed) dock.child(small("Closed elsewhere. Your answer was not sent.").text_color(t.blocked))
    else {
      if (draft.error) dock.child(small(draft.error).text_color(t.blocked))

      if (form) {
        if (missing) dock.child(small("Complete the required fields to answer."))
        actions.child(
          actionPill(
            t,
            `${key}-answer`,
            "Answer",
            "Answer",
            true,
            disabled || missing || !Object.keys(answer).length,
            (cx) => send({ answer }, cx),
          ),
        )

        if (form.metadata.kind !== "plan")
          actions.child(actionPill(t, `${key}-cancel`, "Cancel", "Cancel", false, disabled, (cx) => send(null, cx)))
      } else {
        for (const { decision, label } of offers(request!)) {
          const reply = (cx: Context) => send(draft.decision(decision), cx)

          if (decision === "always") {
            actions.child(
              button(`${key}-${decision}`, label)
                .disabled(disabled)
                .min_w(0)
                .px(CONTROL_INSET_X)
                .py(4)
                .rounded(RADIUS)
                .border(1)
                .border_color(t.border)
                .bg(t.background)
                .text_size(META)
                .text_color(t.foreground)
                .when(!disabled, (el) =>
                  el
                    .cursor_pointer()
                    .hover((s) => s.bg(t.hover))
                    .on_click((_, cx) => reply(cx)),
                )
                .child(div().min_w(0).child(label)),
            )
          } else actions.child(actionPill(t, `${key}-${decision}`, label, label, decision === "once", disabled, reply))
        }
      }
    }
  } else dock.child(small(isAsking(agent) ? "Answer in the session." : "Go on in the session."))

  actions.child(
    actionPill(
      t,
      "attention-answer-open-" + key,
      "Open session",
      "Open session",
      false,
      !group || !agent.address,
      (cx) => openSessionOrStart(group!, { session: agent, environmentId: session.environmentId, fresh: false }, cx),
    ),
  )

  return raisedSurface(t, v_flex().flex_1().min_w(0).h_full())
    .p(CARD_INSET_X * 2)
    .gap(SECTION_GAP)
    .child(scrolledDetail("attention-detail-" + key, content))
    .child(dock.child(actions))
}
