import { hasForm, layout, rawTextsOf, surfaceOf } from "@vibest/a2ui/surface"
import type { Waiting } from "@vibest/state/asked"
import { issueUpdate, oneLine } from "@vibest/state/attention"
import { type Evidence, extractEvidence } from "@vibest/state/evidence"
import type { FileIssue } from "@vibest/state/panel-file"
import type { VibestAttention, VibestIssue } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import type { PullRow } from "@vibest/state/pulls"
import {
  cannotWatch,
  environmentPlace,
  isDisconnected,
  sameSession,
  sessionKey,
  type SessionRef,
  type VibestState,
} from "@vibest/state/vibest-model"
import { h_flex } from "gpui-base"
import { type AsyncContext, type Context, div } from "gpui-kit"
import { checking, notify } from "herdr"

import { agentBodyParts } from "./agent-questions.ts"
import { dismissOrResolveButton } from "./ask-detail.ts"
import { drawnFormParts, mountUi, type ShownUi } from "./attention-card.ts"
import { answerFor, askKey } from "./attention-selection.ts"
import { actionPill } from "./card.ts"
import { controlName, environmentName } from "./control-name.ts"
import type { Inputs } from "./inputs.ts"
import type { QuestionAnswer } from "./question-answer.ts"
import { askFactsLine, type QuestionMeasurements, type QuestionPaneProps } from "./question-pane.ts"
import { markdown, plain, type ShownBodies } from "./selectable-text.ts"
import { openSessionOrStart } from "./session-ui.ts"
import { type AskContext, asks } from "./shared-asks.ts"
import { BODY } from "./text-size.ts"
import type { Theme } from "./theme-colors.ts"
import { INLINE_GAP } from "./tokens.ts"
import {
  answerSession,
  attentionUi,
  issueOf,
  linkedSession,
  replyAttention,
  resolveAttention,
  type SessionAnswer,
  type SharedVibestState,
} from "./vibest-source.ts"

export const waitingProjectId = (item: Waiting): string =>
  "agent" in item ? item.agent.session.projectId : item.projectId

export const waitingEvidenceKey = (item: Waiting): string =>
  "agent" in item ? `${sessionKey(item.agent.session)}:${item.requestId ?? ""}` : askKey(item)

export const readAttentionUi = (cx: AsyncContext, item: VibestAttention): ShownUi | null => {
  if (item.ui?.type !== "a2ui" || checking()) return null

  const key = askKey(item)
  const known = asks.uis.get(key)

  if (known) return known

  const loading: ShownUi = { state: "loading" }

  asks.uis.set(key, loading)

  cx.spawn(
    async () => {
      const result = await attentionUi(item.projectId, item.environmentId, item.attentionId).then(
        (answer): ShownUi => {
          if (answer === null) return { state: "failed", why: "No response from vibest." }

          const surface = surfaceOf(answer.messages)

          return surface === null ? { state: "summary" } : mountUi(surface)
        },
        (cause: unknown): ShownUi => ({ state: "failed", why: cause instanceof Error ? cause.message : String(cause) }),
      )

      if (asks.uis.get(key) !== loading) return

      asks.uis.set(key, result)
      asks.redraw()
    },
    { owner: null },
  )

  return loading
}

export const readAttentionIssue = (
  cx: AsyncContext,
  feed: SharedVibestState,
  item: VibestAttention,
  disconnected: boolean,
): VibestIssue | null | "loading" => {
  if (item.issueId === null || checking()) return null

  const update = issueUpdate(feed.issues, item)

  if (update !== null) return update

  const key = `${item.environmentId}:${item.issueId}`

  if (disconnected) {
    const known = asks.issues.peek(key)

    return known === undefined ? null : known.loading ? "loading" : known.value
  }

  const entry = asks.issues.read(key, (finish) => {
    cx.spawn(
      async () => {
        const found = await issueOf(item.projectId, item.environmentId, item.issueId!).catch((): null => null)

        finish(found)
        asks.redraw()
      },
      { owner: null },
    )
  })

  return entry.loading ? "loading" : entry.value
}

export const readLinkedAsker = (
  cx: AsyncContext,
  { environmentId, sessionId }: VibestAttention,
  disconnected: boolean,
): AskContext | null => {
  if (sessionId === null || checking()) return null

  const ref = { environmentId, sessionId }
  const key = sessionKey(ref)

  if (disconnected) {
    const known = asks.askers.peek(key)

    return known && !known.loading ? known.value : null
  }

  const entry = asks.askers.read(key, (finish) => {
    cx.spawn(
      async () => {
        const session = await linkedSession(ref).catch((): null => null)

        finish(session)
        asks.redraw()
      },
      { owner: null },
    )
  })

  return entry.loading ? null : entry.value
}

export const sendAttentionAnswer = (
  cx: AsyncContext,
  item: VibestAttention,
  message: string | null,
  onDone?: () => void,
): void => {
  const key = askKey(item)

  if (asks.busy.has(key)) return

  asks.busy.add(key)

  cx.spawn(
    async () => {
      try {
        if (message === null) await resolveAttention(item.projectId, item.environmentId, item.attentionId)
        else await replyAttention(item.projectId, item.environmentId, item.attentionId, message)

        asks.uis.set(key, { state: "summary" })
        asks.busy.delete(key)
        onDone?.()
        asks.redraw()
      } catch {
        asks.busy.delete(key)
        asks.redraw()
        notify({
          title: `Couldn't ${message === null ? "resolve" : "answer"} ${oneLine(item.summary)}`,
          level: "error",
        })
      }
    },
    { owner: null },
  )
}

export const sendAgentAnswer = (
  cx: AsyncContext,
  draft: QuestionAnswer,
  payload: SessionAnswer,
  onDone?: () => void,
): void => {
  cx.spawn(
    async () => {
      await draft.send(payload, answerSession)

      if (draft.status === "sent") onDone?.()

      asks.redraw()
    },
    { owner: null },
  )
}

export interface BuildQuestionOptions {
  readonly cx: AsyncContext
  readonly feed: SharedVibestState
  readonly state: VibestState
  readonly group: ProjectGroup | null
  readonly item: Waiting
  readonly closed: boolean
  readonly isPage: boolean
  readonly beside: SessionRef | null
  readonly total: number
  readonly hasPrev: boolean
  readonly hasNext: boolean
  readonly expanded: boolean
  readonly widthPx: number
  readonly scrollAll: boolean
  readonly maxHeight: number | null
  readonly pulls: readonly PullRow[]
  readonly now: number
  readonly bodies: ShownBodies
  readonly inputs: Inputs
  readonly isEvidenceActive: (ev: Evidence) => boolean
  readonly isIssueActive: (issue: FileIssue) => boolean
  readonly onPrev: (cx: Context) => void
  readonly onNext: (cx: Context) => void
  readonly onPutAway: (cx: Context) => void
  readonly onToggleExpanded: (cx: Context) => void
  readonly onToggleEvidence: (ev: Evidence, cx: Context) => void
  readonly onStepEvidence: (delta: 1 | -1, cx: Context) => void
  readonly onToggleIssue: (issue: FileIssue, cx: Context) => void
  readonly onAnswered?: () => void
  readonly onMeasure?: (part: keyof QuestionMeasurements, height: number, cx: Context) => void
}

export interface BuiltQuestion {
  readonly props: QuestionPaneProps
  readonly evidence: readonly Evidence[]
  readonly hasControls: boolean
}

export const buildQuestionPane = (t: Theme, opts: BuildQuestionOptions): BuiltQuestion => {
  const { item, state, group, closed, isPage, beside, now, cx, feed } = opts
  const key = askKey(item)
  const disconnected = isDisconnected(state, item.environmentId)
  const machinePlace = environmentPlace(state, item.environmentId)
  const machineLabel = machinePlace.label
  const projectLabel = isPage ? (group?.label ?? null) : null
  const isBesideSession = (ref: SessionRef): boolean => beside !== null && sameSession(beside, ref)

  if ("agent" in item) {
    const draft = asks.questions.drafts.get(key)
    const request = draft?.request
    const agentForm = request && "fields" in request ? request : null
    const title = agentForm?.title ?? item.summary
    const status = asks.questions.status(state, item.agent.session)
    const isBeside = !isPage && isBesideSession(item.agent.session)
    const texts = [title, item.more ?? "", agentForm?.description ?? "", item.agent.session.task ?? ""].filter(Boolean)

    const linkedIssues = feed.issues.filter(
      (issue) =>
        issue.environmentId === item.environmentId &&
        issue.projectId === item.agent.session.projectId &&
        issue.sessions.some((s) => sameSession(s, item.agent.session)),
    )

    const evidence = extractEvidence(item.environmentId, texts, linkedIssues, opts.pulls)

    const { fieldsCol, dock } = agentBodyParts(t, {
      group,
      item,
      draft,
      isClosed: closed,
      status,
      isBeside,
      inline: true,
      bodies: opts.bodies,
      inputs: opts.inputs,
      answer: (d, payload, clickCx) => {
        sendAgentAnswer(cx, d, payload, opts.onAnswered)
        clickCx.notify()
      },
    })

    const openSession =
      !disconnected && !isBeside && group !== null && item.agent.address
        ? {
            id: `attention-open-${sessionKey(item.agent.session)}`,
            onPress: (clickCx: Context) =>
              openSessionOrStart(
                group,
                { session: item.agent, environmentId: item.environmentId, fresh: false },
                clickCx,
              ),
          }
        : null

    const facts = askFactsLine(t, {
      project: projectLabel,
      askerHarness: item.agent.session.harness,
      askerTitle: item.agent.session.title,
      updatedAt: item.updatedAt,
      now,
      machine: machineLabel,
      issue: null,
      openSession,
      disconnected,
      closed,
    })

    const id = `${sessionKey(item.agent.session)}-${item.requestId ?? "wait"}`

    return {
      evidence,
      hasControls: Boolean(agentForm && agentForm.fields.length > 0),
      props: {
        id,
        isPage,
        title,
        tone: disconnected || closed ? t.muted : t.foreground,
        total: opts.total,
        hasPrev: opts.hasPrev,
        hasNext: opts.hasNext,
        onPrev: opts.onPrev,
        onNext: opts.onNext,
        resolveButton: null,
        onPutAway: opts.onPutAway,
        facts,
        words: fieldsCol,
        wordsCut: false,
        expanded: opts.expanded,
        onToggleExpanded: opts.onToggleExpanded,
        controls: [],
        evidence,
        pulls: opts.pulls,
        isEvidenceActive: opts.isEvidenceActive,
        onToggleEvidence: opts.onToggleEvidence,
        onStepEvidence: opts.onStepEvidence,
        closedNotice: null,
        awayNotice: null,
        answer: dock,
        scrollAll: opts.scrollAll,
        maxHeight: opts.maxHeight,
        onMeasure: opts.onMeasure,
      },
    }
  }

  const busy = asks.busy.has(key)
  const info = answerFor(group, item, disconnected)
  const asker = info.context ?? (info.canAnswer ? readLinkedAsker(cx, item, disconnected) : null)
  const issue = readAttentionIssue(cx, feed, item, disconnected)
  const issueKnown = issue !== null && issue !== "loading" ? issue : null
  const shown = closed || disconnected ? asks.uis.get(key) : info.canAnswer ? readAttentionUi(cx, item) : null
  const tree = shown?.state === "drawn" ? layout(shown.surface, shown.data) : null
  const withForm = hasForm(shown?.state ?? null, tree)
  const machine = environmentName(machinePlace)

  const away = disconnected
    ? `${cannotWatch(state.note) ? state.note : `${machine} is disconnected`}. Answer when it is back.`
    : null

  const texts = [
    item.summary,
    ...(tree !== null ? rawTextsOf(tree) : []),
    ...(!withForm && asker?.task ? [asker.task] : []),
  ]

  const evidence = extractEvidence(item.environmentId, texts, issueKnown ? [issueKnown] : [], opts.pulls)

  const isBeside = Boolean(!isPage && info.target?.session && isBesideSession(info.target.session.session))

  const parts =
    shown?.state === "drawn" && tree !== null
      ? drawnFormParts(
          t,
          item,
          shown,
          tree,
          {
            sending: busy,
            closed,
            away: !closed && disconnected,
            bodies: opts.bodies,
            inputs: opts.inputs,
            answer: (message, clickCx) => {
              sendAttentionAnswer(cx, item, message, opts.onAnswered)
              clickCx.notify()
            },
          },
          opts.widthPx,
          opts.expanded,
        )
      : null

  const openSession =
    !disconnected && group !== null && info.target?.session && !isBeside
      ? {
          id: `attention-open-${item.attentionId}`,
          onPress: (clickCx: Context) => openSessionOrStart(group, info.target!, clickCx),
        }
      : null

  const issueChip =
    issueKnown !== null
      ? (() => {
          const ref: FileIssue = {
            issueId: issueKnown.issueId,
            number: issueKnown.number,
            environmentId: item.environmentId,
          }

          return {
            id: `attention-issue-${item.attentionId}`,
            number: issueKnown.number,
            title: issueKnown.title,
            active: opts.isIssueActive(ref),
            disabled: disconnected || group === null,
            onPress: (clickCx: Context) => opts.onToggleIssue(ref, clickCx),
          }
        })()
      : null

  const facts = askFactsLine(t, {
    project: projectLabel,
    askerHarness: asker?.harness ?? null,
    askerTitle: asker?.title ?? null,
    updatedAt: item.updatedAt,
    now,
    machine: machineLabel,
    issue: issueChip,
    openSession: parts !== null ? openSession : null,
    disconnected,
    closed,
  })

  const taskWords =
    parts === null && !withForm && asker?.task
      ? div()
          .text_size(BODY)
          .text_color(t.foreground)
          .child(markdown(t, opts.bodies, item.attentionId, `attention-task-${item.attentionId}`, asker.task))
      : null

  const fallbackAnswer =
    parts !== null
      ? parts.dock
      : away === null && shown?.state === "failed"
        ? h_flex()
            .w_full()
            .gap(INLINE_GAP)
            .items_center()
            .child(
              div()
                .flex_1()
                .min_w(0)
                .text_size(BODY)
                .text_color(t.ansi1)
                .child(plain(`attention-failed-${key}`, `Couldn't load the form: ${shown.why}`)),
            )
            .child(
              actionPill(t, "attention-retry", "Try again", "Try again", false, false, (clickCx) => {
                asks.uis.delete(key)
                clickCx.notify()
              }),
            )
        : away === null && shown?.state === "loading"
          ? div().text_size(BODY).text_color(t.muted).child("Loading the form…")
          : h_flex()
              .w_full()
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
                        ? "No session asked this, so there is no one to answer. Resolve it when it is done."
                        : "No form for this one. Answer in the session, in your own words."),
                  ),
              )
              .when(openSession !== null, (el) =>
                el.child(
                  actionPill(
                    t,
                    `attention-answer-open-${item.attentionId}`,
                    controlName("Open session for", item.summary),
                    "Open session",
                    false,
                    false,
                    openSession!.onPress,
                  ),
                ),
              )

  const resolveBtn =
    !closed && !disconnected && !busy
      ? dismissOrResolveButton(t, item, (clickCx) => {
          sendAttentionAnswer(cx, item, null, opts.onAnswered)
          clickCx.notify()
        })
      : null

  return {
    evidence,
    hasControls: parts?.hasControls ?? false,
    props: {
      id: item.attentionId,
      isPage,
      title: item.summary,
      tone: disconnected || closed ? t.muted : t.foreground,
      total: opts.total,
      hasPrev: opts.hasPrev,
      hasNext: opts.hasNext,
      onPrev: opts.onPrev,
      onNext: opts.onNext,
      resolveButton: resolveBtn,
      onPutAway: opts.onPutAway,
      facts,
      words: parts !== null ? parts.words : taskWords,
      wordsCut: parts?.wordsCut ?? false,
      expanded: opts.expanded,
      onToggleExpanded: opts.onToggleExpanded,
      controls: parts?.controls ?? [],
      evidence,
      pulls: opts.pulls,
      isEvidenceActive: opts.isEvidenceActive,
      onToggleEvidence: opts.onToggleEvidence,
      onStepEvidence: opts.onStepEvidence,
      closedNotice: closed ? "Closed elsewhere. Your answer was not sent." : null,
      awayNotice: !closed && parts !== null ? away : null,
      answer: fallbackAnswer,
      scrollAll: opts.scrollAll,
      maxHeight: opts.maxHeight,
      onMeasure: opts.onMeasure,
    },
  }
}
