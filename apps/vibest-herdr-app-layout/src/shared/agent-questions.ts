import { type AgentQuestion, type OpenRequest, waiting } from "@vibest/state/asked"
import { ago } from "@vibest/state/automations"
import { isAsking, waitingAgents } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import {
  environmentPlace,
  isDisconnected,
  sessionKey,
  type SessionRef,
  type VibestState,
} from "@vibest/state/vibest-model"
import { h_flex, Scrollbar, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element } from "gpui-kit"
import { checking, window } from "herdr"

import { mark } from "./attention-card.ts"
import { askKey } from "./attention-selection.ts"
import { actionPill } from "./card.ts"
import { environmentName } from "./control-name.ts"
import { button } from "./controls.ts"
import { harnessVisual } from "./harness-visual.ts"
import { type HubView, readRequests } from "./hub-data.ts"
import type { Inputs } from "./inputs.ts"
import { INSTEAD, offers, QuestionAnswer, takesWords } from "./question-answer.ts"
import { markdown, plain, type ShownBodies } from "./selectable-text.ts"
import { openSessionOrStart } from "./session-ui.ts"
import { BODY, BODY_LINE, META, META_LINE, TITLE } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import { BUTTON_SM_PAD_X, CARD_RADIUS, CONTROL_INSET_X, INLINE_GAP, SECTION_GAP } from "./tokens.ts"
import { toolTile } from "./tool-tile.ts"
import { type SessionAnswer, sessionRequests } from "./vibest-source.ts"

export const NOTIFICATION_SPACE = 96
const TEXT_X = 24
const READ_MAX = 760
const ASKER_TILE = 22

export interface ProjectPlace {
  readonly environmentId: string
  readonly projectId: string
}

interface Read {
  readonly environmentId: string
  revision: number
  status: "loading" | "failed" | "ready"
  requests: readonly OpenRequest[]
}

export class AgentQuestions {
  readonly drafts = new Map<string, QuestionAnswer>()
  private readonly reads = new Map<string, Read>()

  constructor(private readonly redraw: () => void) {}

  status(state: VibestState, session: SessionRef): Read["status"] {
    if (state.note || isDisconnected(state, session.environmentId)) return "failed"

    return this.reads.get(sessionKey(session))?.status ?? "ready"
  }

  retry(session?: SessionRef): void {
    for (const [key, read] of this.reads) {
      if (read.status === "failed" && (!session || sessionKey(session) === key)) read.revision = -1
    }
  }

  rows(state: VibestState, data: HubView, cx: AsyncContext, shown: (at: ProjectPlace) => boolean) {
    const asking = waitingAgents(state, []).filter(isAsking)
    const live = new Set(asking.map(({ session }) => sessionKey(session)))

    for (const [key, read] of this.reads) {
      if (state.note || isDisconnected(state, read.environmentId)) read.revision = -1
      else if (!live.has(key)) this.reads.delete(key)
    }

    if (!checking() && window()?.visible && !state.note) {
      for (const { session } of asking) {
        if (!shown(session)) continue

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

        const reading = async () => {
          const { status, requests, refs } = await readRequests(session, sessionRequests, read.requests)

          if (this.reads.get(key) !== read) return
          read.status = status
          read.requests = refs

          requests?.forEach((request, index) => {
            const ref = refs[index]
            const id = askKey(ref)

            if (!this.drafts.has(id)) this.drafts.set(id, new QuestionAnswer(ref, request))
          })

          this.redraw()
        }

        cx.spawn(reading, { owner: null })
      }
    }

    const requests = [...this.reads.values()].flatMap((read) => read.requests)

    return waiting(state, data.attention, requests, (ref) => this.drafts.get(askKey(ref))?.request)
  }
}

export const scrolledDetail = (id: string, content: Element): Element =>
  v_flex()
    .relative()
    .flex_1()
    .min_h(0)
    .child(v_flex().id(id).size_full().overflow_y_scroll().child(content))
    .child(Scrollbar.vertical(id).mode("always").absolute().inset_0())

export interface AgentBodyOptions {
  readonly group: ProjectGroup | null
  readonly item: AgentQuestion
  readonly draft: QuestionAnswer | undefined
  readonly isClosed: boolean
  readonly status: Read["status"]
  readonly isBeside: boolean
  readonly inline: boolean
  readonly bodies: ShownBodies
  readonly inputs: Inputs
  answer(draft: QuestionAnswer, payload: SessionAnswer, cx: Context): void
}

export const agentBodyParts = (t: Theme, options: AgentBodyOptions) => {
  const { group, item, draft, isClosed, status, isBeside, bodies, inputs, answer } = options
  const { agent, facts } = item
  const { session } = agent
  const key = askKey(item)
  const request = draft?.request
  const form = request && "fields" in request ? request : null
  const more = form ? form.description : item.more
  const closed = isClosed || draft?.status === "closed"
  const disabled = closed || status !== "ready" || draft?.status !== "open"

  const text = (value: string | Element) =>
    div().whitespace_normal().text_size(BODY).line_height(BODY_LINE).text_color(t.foreground).child(value)

  const quiet = (value: string | Element) => div().whitespace_normal().text_size(BODY).text_color(t.muted).child(value)

  const explain = (value: string | Element) =>
    div().whitespace_normal().text_size(META).line_height(META_LINE).text_color(t.muted).child(value)

  const fieldsCol = v_flex()
    .flex_none()
    .gap(SECTION_GAP)
    .when(!!more, (el) =>
      el.child(
        div()
          .text_size(BODY)
          .text_color(t.foreground)
          .child(markdown(t, bodies, key, "attention-asked-" + key, more!)),
      ),
    )
    .children(facts.map((fact, i) => explain(plain(`attention-fact-${key}-${i}`, fact))))

  const dock = v_flex().flex_none().gap(INLINE_GAP)
  const actions = h_flex().flex_wrap().gap(INLINE_GAP).items_center()

  if (draft) {
    const send = (payload: SessionAnswer, cx: Context) => answer(draft, payload, cx)

    const { answer: reply, fields, missing } = draft.form

    for (const field of fields) {
      const id = `${key}-${field.key}`
      const section = v_flex().gap(INLINE_GAP)

      if (field.title) {
        const heading = plain(`${id}-title`, field.title)

        section.child(field.description ? explain(heading).font_medium() : text(heading).font_medium())
      }

      if (field.description) section.child(text(plain(`${id}-description`, field.description)).font_medium())

      for (const [i, option] of (field.options ?? []).entries()) {
        const on = draft.choices.get(field.key)?.includes(option.value) ?? false
        const single = field.type === "string"
        section.child(
          button(`${id}-${i}`, option.label)
            .role(single ? "radio_button" : "check_box")
            .checked(on)
            .disabled(disabled)
            .items_start()
            .gap(INLINE_GAP)
            .when(!disabled, (el) =>
              el.cursor_pointer().on_click((_, cx) => {
                draft.choose(field, option.value)
                cx.notify()
              }),
            )
            .child(mark(t, single, on).mt(2))
            .child(
              v_flex()
                .flex_1()
                .min_w(0)
                .gap(2)
                .child(text(option.label))
                .when(!!option.description, (el) => el.child(explain(option.description!))),
            ),
        )
      }

      if (takesWords(field)) {
        const words = draft.words.get(field.key)

        const frame = div()
          .rounded(CARD_RADIUS)
          .border(1)
          .border_color(t.input)
          .bg(t.background)
          .p(CONTROL_INSET_X)
          .text_size(BODY)
          .text_color(t.foreground)

        if (closed) {
          if (words) section.child(frame.child(plain(`${id}-draft`, words)))
        } else {
          const input = inputs.element(key, {
            id,
            long: true,
            words: words ?? "",
            placeholder:
              (field.type === "string" && field.placeholder) ||
              (field.options ? "Other…" : field.key === "message" ? INSTEAD : "Your answer"),
            write: (next) => draft.write(field, next),
          })

          section.child(frame.h(64).when(input !== null, (el) => el.child(input!.size_full().disabled(disabled))))
        }
      }

      fieldsCol.child(section)
    }

    if (closed) dock.child(quiet("Closed elsewhere. Your answer was not sent.").text_color(t.blocked))
    else {
      if (draft.error) dock.child(quiet(plain(`${key}-error`, draft.error)).text_color(t.blocked))

      const plan = draft.planButtons

      if (plan) {
        for (const { value, label, answer: replyAnswer } of plan)
          actions.child(
            actionPill(t, `${key}-${value}`, label, label, false, disabled, (cx) => send({ answer: replyAnswer }, cx)),
          )
      } else if (form) {
        if (missing) dock.child(quiet("Complete the required fields to answer."))
        actions.child(
          actionPill(
            t,
            `${key}-answer`,
            "Answer",
            "Answer",
            true,
            disabled || missing || !Object.keys(reply).length,
            (cx) => send({ answer: reply }, cx),
          ),
        )
      } else {
        for (const { decision, label } of offers(request!)) {
          const decide = (cx: Context) => send(draft.decision(decision), cx)

          if (decision === "always") {
            actions.child(
              button(`${key}-${decision}`, label)
                .disabled(disabled)
                .min_w(0)
                .px(BUTTON_SM_PAD_X)
                .py(4)
                .rounded(CARD_RADIUS)
                .border(1)
                .border_color(t.border)
                .bg(t.background)
                .text_size(BODY)
                .font_medium()
                .text_color(disabled ? t.dim : t.foreground)
                .when(!disabled, (el) =>
                  el
                    .cursor_pointer()
                    .hover((s) => s.bg(t.hover))
                    .on_click((_, cx) => decide(cx)),
                )
                .child(div().min_w(0).child(label)),
            )
          } else actions.child(actionPill(t, `${key}-${decision}`, label, label, decision === "once", disabled, decide))
        }
      }
    }
  } else if (status === "ready") dock.child(quiet(isAsking(agent) ? "Answer in the session." : "Go on in the session."))

  if (status === "failed")
    dock.child(
      quiet(plain(`${key}-unread`, "Cannot read this request now. Reopen it to try again.")).text_color(t.blocked),
    )
  else if (status === "loading") dock.child(quiet("Reading the request…"))

  if (!isBeside && !draft)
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

  return { fieldsCol, dock: dock.child(actions), form }
}

export const agentInlineBody = (t: Theme, options: AgentBodyOptions): Element => {
  const { fieldsCol, dock } = agentBodyParts(t, { ...options, inline: true })

  return v_flex().w_full().gap(12).child(fieldsCol).child(dock)
}

export interface AgentDetailResult {
  readonly open: Element | null
  readonly content: Element
}

export const agentDetail = (
  t: Theme,
  state: VibestState,
  group: ProjectGroup | null,
  item: AgentQuestion,
  draft: QuestionAnswer | undefined,
  isClosed: boolean,
  status: Read["status"],
  isBeside: boolean,
  bodies: ShownBodies,
  inputs: Inputs,
  answer: (draft: QuestionAnswer, payload: SessionAnswer, cx: Context) => void,
): AgentDetailResult => {
  const { agent, summary, updatedAt } = item
  const { session } = agent
  const key = askKey(item)
  const request = draft?.request
  const form = request && "fields" in request ? request : null
  const subagent = form ? form.metadata.subagent : request && "subagent" in request ? request.subagent : null
  const machine = environmentName(environmentPlace(state, item.environmentId))
  const small = (value: string | Element) => div().text_size(META).text_color(t.muted).child(value)

  const { fieldsCol, dock } = agentBodyParts(t, {
    group,
    item,
    draft,
    isClosed,
    status,
    isBeside,
    inline: false,
    bodies,
    inputs,
    answer,
  })

  const open =
    !isBeside && draft !== undefined && group !== null && agent.address !== null
      ? actionPill(t, "attention-answer-open-" + key, "Open session", "Open session", false, false, (cx) =>
          openSessionOrStart(group, { session: agent, environmentId: session.environmentId, fresh: false }, cx),
        )
      : null

  const meta = h_flex()
    .w_full()
    .flex_wrap()
    .gap(INLINE_GAP)
    .items_center()
    .child(toolTile(harnessVisual(session.harness, []).icon, ASKER_TILE))
    .child(small(session.title).flex_initial().min_w(0).truncate())
    .when(subagent !== null && subagent !== "", (el) => el.child(small(subagent!)))
    .child(small(ago(updatedAt, Date.now())))
    .child(small(`on ${machine}`))

  const head = v_flex()
    .w_full()
    .gap(12)
    .child(
      div()
        .w_full()
        .text_size(TITLE)
        .font_semibold()
        .text_color(t.foreground)
        .child(plain("attention-title-" + key, form?.title ?? summary)),
    )
    .child(meta)

  const content = v_flex().flex_none().w_full().max_w(READ_MAX).gap(20).child(head).child(fieldsCol)

  return {
    open,
    content: v_flex()
      .flex_1()
      .min_w(0)
      .h_full()
      .px(TEXT_X)
      .pb(16)
      .child(scrolledDetail("attention-detail-" + key, content.child(dock).pb(NOTIFICATION_SPACE))),
  }
}
