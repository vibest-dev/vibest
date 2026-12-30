import { hasForm, layout } from "@vibest/a2ui/surface"
import type { Waiting } from "@vibest/state/asked"
import type { VibestAttention, VibestIssue } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import type { SessionOrStart } from "@vibest/state/project-page"
import { lastActiveProjectTab } from "@vibest/state/project-tabs"
import { cannotWatch, environmentPlace, isDisconnected, type VibestState } from "@vibest/state/vibest-model"
import { h_flex, v_flex } from "gpui-base"
import { type Context, div, type Element } from "gpui-kit"

import { drawnFormParts, type ShownUi } from "./attention-card.ts"
import { askKey, asksForm, showAttentionIssue } from "./attention-selection.ts"
import { actionPill } from "./card.ts"
import { controlName, environmentName } from "./control-name.ts"
import { button, oneLine as oneLineText } from "./controls.ts"
import { INLINE_HIT_BOX, inlineIconButton } from "./icon-button.ts"
import type { Inputs } from "./inputs.ts"
import { showPanelIssue } from "./panel-tabs.ts"
import { part } from "./part.ts"
import { readProjectTabs } from "./project-tabs-store.ts"
import { markdown, plain, type ShownBodies } from "./selectable-text.ts"
import { openSessionOrStart, openTop, showProjectHome } from "./session-ui.ts"
import type { AskContext } from "./shared-asks.ts"
import { BODY, META } from "./text-size.ts"
import { destructiveColor, type Theme } from "./theme-colors.ts"
import { INLINE_GAP, INLINE_GAP_TIGHT, ROW_HEIGHT } from "./tokens.ts"

export interface AskDetailView {
  readonly group: ProjectGroup | null
  readonly item: VibestAttention
  readonly closed: boolean
  readonly context: AskContext | null
  readonly target: SessionOrStart | null
  readonly shown: ShownUi | null | undefined
  readonly sending: boolean
  readonly isBeside: boolean
  readonly widthPx: number
  readonly expanded: boolean
  readonly evidence: Element | null
  readonly bodies: ShownBodies
  readonly inputs: Inputs
  toggleExpanded(cx: Context): void
  retry(cx: Context): void
  send(message: string, cx: Context): void
}

export const dismissOrResolveButton = (t: Theme, item: VibestAttention, onPress: (cx: Context) => void): Element => {
  const dismiss = asksForm(item)
  const verb = dismiss ? "Dismiss" : "Resolve"

  return inlineIconButton(
    t,
    `attention-resolve-${item.attentionId}`,
    dismiss ? "x" : "check",
    controlName(verb, item.summary),
    onPress,
  ).tooltip(verb)
}

export interface AskFactsProps {
  readonly id: string
  readonly item: Waiting
  readonly group: ProjectGroup | null
  readonly asker: AskContext | null
  readonly subagent: string | null
  readonly machine: string
  readonly issue: VibestIssue | null
  readonly resolve: VibestAttention | null
  readonly disconnected: boolean
  readonly busy: boolean
  readonly openAction: ((cx: Context) => void) | null
  onResolve(item: VibestAttention, cx: Context): void
}

export const askFacts = (t: Theme, props: AskFactsProps): Element => {
  const { id, item, group, asker, subagent, machine, issue, resolve, disconnected, busy, openAction } = props

  const who = ((): Element | null => {
    if (asker !== null && openAction !== null) {
      const label = asker.title || "Open session"

      return button(`attention-open-${id}`, label)
        .min_w(0)
        .max_w_full()
        .text_size(META)
        .font_medium()
        .text_color(t.foreground)
        .cursor_pointer()
        .tooltip("Open session")
        .on_click((_e, cx) => {
          cx.stop_propagation()
          openAction(cx)
        })
        .child(oneLineText(label))
    }

    if (asker !== null && asker.title !== "") {
      return div().min_w(0).max_w_full().truncate().text_size(META).text_color(t.muted).child(asker.title)
    }

    if (openAction !== null) {
      return button(`attention-open-${id}`, "Open session")
        .text_size(META)
        .text_color(t.muted)
        .hover((el) => el.text_color(t.foreground))
        .cursor_pointer()
        .on_click((_e, cx) => {
          cx.stop_propagation()
          openAction(cx)
        })
        .child("Open session")
    }

    return null
  })()

  const issueLink =
    !("agent" in item) && issue !== null
      ? group === null || disconnected
        ? div().text_size(META).text_color(t.muted).child(`I-${issue.number}`)
        : button(`attention-issue-${item.attentionId}`, `I-${issue.number}`)
            .text_size(META)
            .text_color(t.muted)
            .hover((el) => el.text_color(t.foreground))
            .cursor_pointer()
            .tooltip(`I-${issue.number} ${issue.title}`)
            .on_click((_e, cx) => {
              cx.stop_propagation()
              showAttentionIssue(group, item, lastActiveProjectTab(readProjectTabs(), group.key), {
                conversation: (shownGroup, top) => openTop(shownGroup, top, cx),
                home: showProjectHome,
                issue: showPanelIssue,
              })
            })
            .child(`I-${issue.number}`)
      : null

  const resolveButton =
    resolve !== null && !busy && !disconnected
      ? dismissOrResolveButton(t, resolve, (cx) => props.onResolve(resolve, cx))
      : null

  return h_flex()
    .w_full()
    .items_start()
    .gap(INLINE_GAP)
    .child(
      h_flex()
        .flex_1()
        .min_w(0)
        .min_h(resolveButton !== null ? INLINE_HIT_BOX : 0)
        .flex_wrap()
        .items_center()
        .gap(INLINE_GAP)
        .when(who !== null, (el) => el.child(who!))
        .when(subagent !== null && subagent !== "", (el) =>
          el.child(div().text_size(META).text_color(t.muted).child(subagent!)),
        )
        .child(div().text_size(META).text_color(t.muted).child(`on ${machine}`))
        .when(issueLink !== null, (el) => el.child(issueLink!)),
    )
    .when(resolveButton !== null, (el) => el.child(resolveButton!))
}

export const askInlineBody = (t: Theme, state: VibestState, view: AskDetailView): Element => {
  const { group, item, closed, context, target, shown, sending, isBeside } = view
  const machine = environmentName(environmentPlace(state, item.environmentId))
  const disconnected = isDisconnected(state, item.environmentId)
  const key = askKey(item)
  const tree = shown?.state === "drawn" ? layout(shown.surface, shown.data) : null
  const withForm = hasForm(shown?.state ?? null, tree)

  const away = disconnected
    ? `${cannotWatch(state.note) ? state.note : `${machine} is disconnected`}. Answer when it is back.`
    : null

  const taskProse =
    !withForm && context?.task
      ? part(
          t,
          "Working on",
          div()
            .text_size(BODY)
            .text_color(t.foreground)
            .child(markdown(t, view.bodies, item.attentionId, `attention-task-${item.attentionId}`, context.task)),
        )
      : null

  const parts =
    shown?.state === "drawn" && tree
      ? drawnFormParts(
          t,
          item,
          shown,
          tree,
          {
            sending,
            closed,
            away: !closed && disconnected,
            bodies: view.bodies,
            inputs: view.inputs,
            answer: (message, cx) => view.send(message, cx),
          },
          view.widthPx,
          view.expanded,
        )
      : null

  const openSession =
    group === null || !target?.session || isBeside || parts !== null
      ? null
      : actionPill(
          t,
          `attention-answer-open-${item.attentionId}`,
          controlName("Open session for", item.summary),
          "Open session",
          false,
          false,
          (cx) => openSessionOrStart(group, target, cx),
        )

  const fallback =
    away === null && shown?.state === "failed"
      ? h_flex()
          .flex_wrap()
          .gap(INLINE_GAP)
          .items_center()
          .child(
            div()
              .flex_1()
              .min_w(0)
              .text_size(BODY)
              .text_color(destructiveColor(t))
              .child(plain("attention-failed-" + key, "Couldn't load the form: " + shown.why)),
          )
          .child(actionPill(t, "attention-retry", "Try again", "Try again", false, false, (cx) => view.retry(cx)))
      : away === null && shown?.state === "loading"
        ? div().text_size(BODY).text_color(t.muted).child("Loading the form…")
        : h_flex()
            .flex_wrap()
            .gap(INLINE_GAP)
            .items_center()
            .justify_between()
            .child(
              div()
                .flex_1()
                .min_w(0)
                .whitespace_normal()
                .text_size(BODY)
                .text_color(t.muted)
                .child(
                  away ??
                    (item.sessionId === null
                      ? "No agent asked this, so there is no one to answer. Resolve it when it is done."
                      : "No form for this one. Answer in the session, in your own words."),
                ),
            )
            .when(openSession !== null, (el) => el.child(openSession!))

  const words = parts ? parts.words : taskProse

  const moreButton = parts?.wordsCut
    ? button(`attention-more-${item.attentionId}`, view.expanded ? "Show less" : "Show more")
        .flex_none()
        .h(ROW_HEIGHT)
        .px(0)
        .items_center()
        .text_size(BODY)
        .font_medium()
        .text_color(t.muted)
        .hover((s) => s.text_color(t.foreground))
        .cursor_pointer()
        .on_click((_e, cx) => {
          cx.stop_propagation()
          view.toggleExpanded(cx)
        })
        .child(view.expanded ? "Show less" : "Show more")
    : null

  const controls =
    parts && parts.controls.length > 0
      ? v_flex()
          .id(`question-controls-${item.attentionId}`)
          .w_full()
          .gap(INLINE_GAP)
          .children([...parts.controls])
      : null

  return v_flex()
    .w_full()
    .gap(INLINE_GAP)
    .when(words !== null, (el) => el.child(words!))
    .when(moreButton !== null, (el) => el.child(h_flex().w_full().child(moreButton!)))
    .when(controls !== null, (el) => el.child(controls!))
    .when(view.evidence !== null, (el) => el.child(view.evidence!))
    .when(parts === null, (el) => el.child(fallback))
    .when(closed, (el) =>
      el.child(
        div().flex_none().text_size(BODY).text_color(t.blocked).child("Closed elsewhere. Your answer was not sent."),
      ),
    )
    .when(!closed && parts !== null && away !== null, (el) =>
      el.child(div().flex_none().text_size(BODY).text_color(t.blocked).child(away!)),
    )
    .when(Boolean(parts?.dock), (el) => el.child(v_flex().flex_none().pt(INLINE_GAP_TIGHT).child(parts!.dock!)))
}
