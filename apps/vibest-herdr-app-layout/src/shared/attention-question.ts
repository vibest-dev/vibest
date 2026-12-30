import type { Drawn } from "@vibest/a2ui/surface"
import type { Waiting } from "@vibest/state/asked"
import { oneLine } from "@vibest/state/attention"
import { plainPreview } from "@vibest/state/attention-links"
import type { VibestAttention } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import type { SessionOrStart } from "@vibest/state/project-page"
import { cannotWatch, environmentPlace, isDisconnected, type VibestState } from "@vibest/state/vibest-model"
import { h_flex, v_flex } from "gpui-base"
import { type Context, div, type Element } from "gpui-kit"

import { agentInlineBody } from "./agent-questions.ts"
import { drawnForm, type ShownUi } from "./attention-card.ts"
import { askKey, asksForm, shouldShowPlainSummary } from "./attention-selection.ts"
import { actionPill } from "./card.ts"
import { controlName, environmentName } from "./control-name.ts"
import type { Inputs } from "./inputs.ts"
import type { QuestionAnswer } from "./question-answer.ts"
import { markdown, plain, type ShownBodies } from "./selectable-text.ts"
import { openSessionOrStart } from "./session-ui.ts"
import type { OwnDraft } from "./shared-asks.ts"
import { BODY, META } from "./text-size.ts"
import { destructiveColor, type Theme } from "./theme-colors.ts"
import { CARD_RADIUS, CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT } from "./tokens.ts"
import type { SessionAnswer } from "./vibest-source.ts"

const CLOSED_NOTE = "Closed elsewhere. Your answer was not sent."
const NO_AGENT_NOTE = "No agent asked this, so there is no one to answer. Dismiss it when it is done."
const OWN_FIELD_H = 56

export const textBlocksOf = (node: Drawn | null): string[] => {
  if (node === null) return []

  if (node.kind === "text") return [node.text]

  if (node.kind === "card") return textBlocksOf(node.child)

  if (node.kind === "column" || node.kind === "row") return node.children.flatMap(textBlocksOf)

  return []
}

export const questionTexts = (item: Waiting, tree: Drawn | null, draft: QuestionAnswer | undefined): string[] => {
  if ("agent" in item) {
    const request = draft?.request
    const form = request && "fields" in request ? request : null
    const rawMore = form ? form.description : item.more

    return rawMore ? [rawMore] : []
  }

  if (tree !== null) return textBlocksOf(tree)

  return item.summary ? [item.summary] : []
}

export const firstWordsOf = (item: Waiting, tree: Drawn | null, draft: QuestionAnswer | undefined): string => {
  if ("agent" in item) return oneLine(item.summary)

  for (const text of questionTexts(item, tree, draft)) {
    const preview = plainPreview(text, 200)

    if (preview !== "") return preview
  }

  return oneLine(item.summary)
}

export interface QuestionBodyProps {
  readonly state: VibestState
  readonly group: ProjectGroup | null
  readonly item: Waiting
  readonly title: string
  readonly closed: boolean
  readonly target: SessionOrStart | null
  readonly shown: ShownUi | null | undefined
  readonly tree: Drawn | null
  readonly ownDraft: OwnDraft | undefined
  readonly agentDraft: QuestionAnswer | undefined
  readonly agentStatus: "loading" | "failed" | "ready"
  readonly sending: boolean
  readonly isBeside: boolean
  readonly bodies: ShownBodies
  readonly inputs: Inputs
  readonly isHeld: () => boolean
  onLinkClick(url: string, cx: Context): void
  retryForm(cx: Context): void
  sendForm(message: string, cx: Context): void
  writeOwn(text: string): void
  sendOwn(cx: Context): void
  answerAgent(draft: QuestionAnswer, payload: SessionAnswer, cx: Context): void
}

const ownFieldView = (t: Theme, item: VibestAttention, props: QuestionBodyProps): Element => {
  const key = askKey(item)
  const id = item.attentionId
  const words = props.ownDraft?.text ?? ""
  const error = props.closed ? null : (props.ownDraft?.error ?? null)
  const disabled = props.sending || props.closed

  const input = props.closed
    ? null
    : props.inputs.element(key, {
        id: `attention-own-${id}`,
        long: true,
        words,
        placeholder: "Answer",
        write: (next) => props.writeOwn(next),
      })

  const openSession =
    props.group !== null && props.target?.session && !props.isBeside
      ? actionPill(
          t,
          `attention-open-${id}`,
          controlName("Open session for", item.summary),
          "Open session",
          false,
          false,
          (cx) => {
            if (props.isHeld()) return

            openSessionOrStart(props.group!, props.target!, cx)
          },
        )
      : null

  const sendButton = actionPill(t, `attention-send-${id}`, "Send", "Send", true, disabled, (cx) => props.sendOwn(cx))

  const box = v_flex()
    .id(`attention-answer-${id}`)
    .w_full()
    .rounded(CARD_RADIUS)
    .border(1)
    .border_color(error !== null ? destructiveColor(t) : t.input)
    .bg(t.surface)
    .p(CONTROL_INSET_X)
    .gap(INLINE_GAP)
    .when(!props.closed, (el) => el.on_mouse_down("left", (_e, cx) => cx.stop_propagation()))
    .child(
      props.closed
        ? div()
            .id(`attention-own-closed-${id}`)
            .w_full()
            .min_h(32)
            .max_h(OWN_FIELD_H)
            .overflow_y_scroll()
            .text_size(BODY)
            .text_color(t.foreground)
            .child(plain(`attention-own-draft-${id}`, words))
        : div()
            .w_full()
            .h(OWN_FIELD_H)
            .text_size(BODY)
            .text_color(t.foreground)
            .when(input !== null, (el) => el.child(input!.size_full().disabled(disabled))),
    )
    .child(
      h_flex()
        .w_full()
        .flex_wrap()
        .items_center()
        .justify_end()
        .gap(INLINE_GAP)
        .when(error !== null, (el) =>
          el.child(
            div().flex_1().min_w(0).whitespace_normal().text_size(META).text_color(destructiveColor(t)).child(error!),
          ),
        )
        .when(openSession !== null, (el) => el.child(openSession!))
        .child(sendButton),
    )

  return v_flex()
    .w_full()
    .gap(INLINE_GAP)
    .child(box)
    .when(props.closed, (el) =>
      el.child(div().w_full().whitespace_normal().text_size(BODY).text_color(t.blocked).child(CLOSED_NOTE)),
    )
}

const withoutFormView = (t: Theme, item: VibestAttention, away: string | null, props: QuestionBodyProps): Element => {
  const showSummary = shouldShowPlainSummary(item.summary, props.title)

  const summary = showSummary
    ? div()
        .w_full()
        .text_size(BODY)
        .text_color(t.foreground)
        .child(
          markdown(
            t,
            props.bodies,
            item.attentionId,
            `attention-summary-${item.attentionId}`,
            item.summary,
            props.onLinkClick,
          ),
        )
    : null

  const answer = ((): Element => {
    if (away !== null) {
      return div().w_full().whitespace_normal().text_size(BODY).text_color(t.blocked).child(away)
    }

    if (item.sessionId === null) {
      const openSession =
        props.group !== null && props.target?.session && !props.isBeside
          ? actionPill(
              t,
              `attention-open-${item.attentionId}`,
              controlName("Open session for", item.summary),
              "Open session",
              false,
              false,
              (cx) => {
                if (props.isHeld()) return

                openSessionOrStart(props.group!, props.target!, cx)
              },
            )
          : null

      return v_flex()
        .w_full()
        .gap(INLINE_GAP)
        .child(div().w_full().whitespace_normal().text_size(BODY).text_color(t.muted).child(NO_AGENT_NOTE))
        .when(openSession !== null, (el) => el.child(h_flex().w_full().child(openSession!)))
    }

    return ownFieldView(t, item, props)
  })()

  return v_flex()
    .w_full()
    .gap(INLINE_GAP * 2)
    .when(summary !== null, (el) => el.child(summary!))
    .child(answer)
}

export const questionBodyView = (t: Theme, props: QuestionBodyProps): Element => {
  const { state, item, closed, shown, tree } = props

  if ("agent" in item) {
    return agentInlineBody(t, {
      group: props.group,
      item,
      draft: props.agentDraft,
      isClosed: closed,
      status: props.agentStatus,
      isBeside: props.isBeside,
      bodies: props.bodies,
      inputs: props.inputs,
      isHeld: props.isHeld,
      onLinkClick: props.onLinkClick,
      answer: props.answerAgent,
    })
  }

  const key = askKey(item)
  const machine = environmentName(environmentPlace(state, item.environmentId))
  const disconnected = isDisconnected(state, item.environmentId)

  const away = disconnected
    ? `${cannotWatch(state.note) ? state.note : `${machine} is disconnected`}. Answer when it is back.`
    : null

  const wantsForm = (closed && shown != null) || asksForm(item)

  if (wantsForm) {
    if (away !== null && (shown == null || shown.state === "failed")) {
      return withoutFormView(t, item, away, props)
    }

    if (shown?.state === "loading") {
      return div().text_size(BODY).text_color(t.muted).child("Loading the form…")
    }

    if (shown?.state === "failed") {
      return h_flex()
        .w_full()
        .flex_wrap()
        .gap(INLINE_GAP)
        .items_center()
        .child(
          div()
            .flex_1()
            .min_w(0)
            .text_size(BODY)
            .text_color(destructiveColor(t))
            .child(plain(`attention-failed-${key}`, `Couldn't load the form: ${shown.why}`)),
        )
        .child(
          actionPill(t, `attention-retry-${item.attentionId}`, "Try again", "Try again", false, false, (cx) => {
            if (props.isHeld()) return

            props.retryForm(cx)
          }),
        )
    }

    if (shown?.state === "drawn" && tree !== null) {
      const form = drawnForm(t, item, shown, tree, {
        sending: props.sending,
        closed,
        away: !closed && disconnected,
        bodies: props.bodies,
        inputs: props.inputs,
        isHeld: props.isHeld,
        onLinkClick: props.onLinkClick,
        answer: (message, cx) => props.sendForm(message, cx),
      })

      const stopNote = closed ? CLOSED_NOTE : away

      return v_flex()
        .id(`attention-answer-${item.attentionId}`)
        .w_full()
        .gap(INLINE_GAP + INLINE_GAP_TIGHT)
        .child(form)
        .when(stopNote !== null, (el) =>
          el.child(div().w_full().whitespace_normal().text_size(BODY).text_color(t.blocked).child(stopNote!)),
        )
    }
  }

  return withoutFormView(t, item, away, props)
}
