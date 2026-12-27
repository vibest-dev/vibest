import { type AgentQuestion, type OpenRequest, type Request, waiting } from "@vibest/state/asked"
import { ago, fenced } from "@vibest/state/automations"
import { isAsking, waitingAgents } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import { isDisconnected, sessionKey, type SessionRef, type VibestState } from "@vibest/state/vibest-model"
import { h_flex, Scrollbar, Textarea, TextareaState, TextView, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element } from "gpui-kit"
import { checking, window } from "herdr"

import { actionPill } from "../../shared/card.ts"
import { button } from "../../shared/controls.ts"
import { harnessVisual } from "../../shared/harness-visual.ts"
import { type HubView, readRequests } from "../../shared/hub-data.ts"
import { openSessionOrStart } from "../../shared/session-ui.ts"
import { BODY, META, SECTION } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { CARD_INSET_X, CONTROL_INSET_X, INLINE_GAP, RADIUS, raisedSurface, SECTION_GAP } from "../../shared/tokens.ts"
import { answerSession, type SessionAnswer, sessionRequests } from "../../shared/vibest-source.ts"
import { mark } from "./attention-card.ts"
import { askKey, type AttentionSelection } from "./attention-selection.ts"
import { fieldsOfRequest, INSTEAD, offers, QuestionAnswer, takesWords } from "./question-answer.ts"

class Draft extends QuestionAnswer {
  readonly inputs = new Map<string, TextareaState>()

  constructor(ref: OpenRequest, request: Request, before?: Draft) {
    super(ref, request, before)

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

export const NOTIFICATION_SPACE = 96

interface Read {
  readonly environmentId: string
  revision: number
  status: "loading" | "failed" | "ready"
  requests: readonly OpenRequest[]
}

export class AgentQuestions {
  drafts = new Map<string, Draft>()
  reads = new Map<string, Read>()

  status(state: VibestState, session: SessionRef): Read["status"] {
    if (state.note || isDisconnected(state, session.environmentId)) return "failed"

    return this.reads.get(sessionKey(session))?.status ?? "ready"
  }

  retry(session?: SessionRef): void {
    for (const [key, read] of this.reads) {
      if (read.status === "failed" && (!session || sessionKey(session) === key)) read.revision = -1
    }
  }

  private draft(ref: OpenRequest, request: Request, open: readonly OpenRequest[], selection: AttentionSelection) {
    const id = askKey(ref)

    if (this.drafts.has(id)) return

    const still = new Set(open.map(askKey))
    const [old, before] = [...this.drafts].find(([key, d]) => !still.has(key) && d.isAskedAgain(ref, request)) ?? []

    this.drafts.set(id, new Draft(ref, request, before))

    if (old === undefined) return

    before!.release()
    this.drafts.delete(old)

    if (selection.selected === old) selection.selected = id
  }

  rows(state: VibestState, data: HubView, selection: AttentionSelection, cx: AsyncContext) {
    const asking = waitingAgents(state, []).filter(isAsking)
    const live = new Set(asking.map(({ session }) => sessionKey(session)))

    for (const [key, read] of this.reads) {
      if (state.note || isDisconnected(state, read.environmentId)) read.revision = -1
      else if (!live.has(key)) this.reads.delete(key)
    }

    if (!checking() && window()?.visible && !state.note) {
      for (const { session } of asking) {
        const key = sessionKey(session)
        const previous = this.reads.get(key)

        if (previous?.revision === data.revision) continue

        const read: Read = {
          environmentId: session.environmentId,
          revision: data.revision,
          status: "loading",
          requests: previous?.requests ?? [],
        }

        this.reads.set(key, read)
        cx.spawn(async (task) => {
          const { status, requests, refs } = await readRequests(session, sessionRequests, read.requests)

          if (this.reads.get(key) !== read) return
          read.status = status
          read.requests = refs

          requests?.forEach((request, index) => this.draft(refs[index], request, refs, selection))

          task.notify()
        })
      }
    }

    const requests = [...this.reads.values()].flatMap((read) => read.requests)

    return waiting(state, data.attention, requests, (ref) => this.drafts.get(askKey(ref))?.request)
  }

  close(): void {
    for (const draft of this.drafts.values()) draft.release()
  }

  forget(keep: ReadonlySet<string>): void {
    for (const [key, draft] of this.drafts) {
      if (keep.has(key) || draft.filled) continue
      draft.release()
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
  draft: Draft | undefined,
  kept: boolean,
  status: Read["status"],
  tasks: AsyncContext,
): Element => {
  const { agent, summary, facts, updatedAt } = item
  const { session } = agent
  const key = askKey(item)
  const request = draft?.request
  const form = request && "fields" in request ? request : null
  const subagent = form ? form.metadata.subagent : request && "subagent" in request ? request.subagent : null
  const more = form ? form.description : item.more
  const closed = draft?.status === "closed" || (kept && status === "ready" && draft?.status !== "sending")
  const disabled = closed || status !== "ready" || draft?.status !== "open"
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

      content.child(section)
    }

    if (closed) dock.child(small("Closed elsewhere. Your answer was not sent.").text_color(t.blocked))
    else {
      if (draft.error) dock.child(small(draft.error).text_color(t.blocked))

      const plan = draft.planButtons

      if (plan) {
        for (const { value, label, answer } of plan)
          actions.child(actionPill(t, `${key}-${value}`, label, label, false, disabled, (cx) => send({ answer }, cx)))
      } else if (form) {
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
                .text_color(disabled ? t.dim : t.foreground)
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
  } else if (status === "ready") dock.child(small(isAsking(agent) ? "Answer in the session." : "Go on in the session."))

  if (status === "failed")
    dock.child(small("Cannot read this request now. Reopen it to try again.").text_color(t.blocked))
  else if (status === "loading") dock.child(small("Reading the request…"))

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
    .child(scrolledDetail("attention-detail-" + key, content.child(dock.child(actions)).pb(NOTIFICATION_SPACE)))
}
