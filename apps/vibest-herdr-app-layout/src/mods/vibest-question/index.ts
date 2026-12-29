import type { Waiting } from "@vibest/state/asked"
import type { Evidence } from "@vibest/state/evidence"
import { type FileIssue, issueFile, listTabOf, type PanelFile, sameFile } from "@vibest/state/panel-file"
import type { ProjectGroup } from "@vibest/state/project-groups"
import {
  EMPTY_CHOICE,
  followQueue,
  nextEvidence,
  putAwayInQueue,
  type QueueChoice,
  selectInQueue,
} from "@vibest/state/question-queue"
import { type SessionRef, type VibestState } from "@vibest/state/vibest-model"
import { v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, View } from "gpui-kit"
import { checking, notify, panes, settings } from "herdr"

import { askKey } from "../../shared/attention-selection.ts"
import { evidencePullFile, exactMember, resolveEvidenceFile } from "../../shared/evidence-resolve.ts"
import type { HubView } from "../../shared/hub-data.ts"
import { Inputs } from "../../shared/inputs.ts"
import { findNode, panelMode, RIGHT_PANEL, WORKSPACE } from "../../shared/layout-tree.ts"
import { liveLayout } from "../../shared/live-layout.ts"
import { setPanelFocus } from "../../shared/panel-focus.ts"
import {
  closeEvidencePanelItem,
  isKeptPanelItem,
  returnToOverviewPanelItem,
  showPanelFile,
  showsPanelItem,
} from "../../shared/panel-tabs.ts"
import { memberKeyOf, panelProject, projectPageKey } from "../../shared/project-selection.ts"
import { heldConversation, sessionInFront } from "../../shared/project-tabs-store.ts"
import { buildQuestionPane, waitingEvidenceKey, waitingProjectId } from "../../shared/question-model.ts"
import {
  emptyMeasurements,
  naturalPaneHeight,
  pinnedPaneHeight,
  type QuestionMeasurements,
  questionPane,
} from "../../shared/question-pane.ts"
import {
  projectQuestionKey,
  putAwayProjectQuestion,
  resizeQuestionCard,
  selectProjectQuestion,
  setProjectClosedKey,
  syncQuestionCardVisible,
} from "../../shared/question-signal.ts"
import {
  DEFAULT_QUESTION_WEIGHT,
  estimatePanelHeight,
  maxQuestionHeight,
  nextQuestionWeight,
  shouldScrollAll,
} from "../../shared/question-sizing.ts"
import { ShownBodies } from "../../shared/selectable-text.ts"
import { asks } from "../../shared/shared-asks.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { projectFolder, SharedVibestState } from "../../shared/vibest-source.ts"
import { viewState } from "../../shared/view-state.ts"

interface OpenedSlot {
  readonly chipKey: string
  readonly item: PanelFile
  readonly owned: boolean
}

interface PendingArtifactOpen {
  readonly evKey: string
  readonly chipKey: string
  readonly groupKey: string
  readonly environmentId: string
  readonly projectId: string
  readonly path: string
  readonly artifact: boolean
}

const hubData = (): HubView | null => {
  const stored = viewState.hub.get()

  return stored === null ? null : { ...stored, revision: stored.revision ?? 0, attention: viewState.attention.get() }
}

const activeInProject = (): boolean => {
  const root = liveLayout()

  return findNode(root, WORKSPACE)?.active === "project-view" && findNode(root, RIGHT_PANEL)?.hidden !== true
}

export default class QuestionPaneView extends View {
  cx!: AsyncContext
  feed!: SharedVibestState
  inputs!: Inputs
  bodies!: ShownBodies
  choices = new Map<string, QueueChoice>()
  expanded = new Set<string>()
  opened = new Map<string, OpenedSlot>()
  pendingOpen: PendingArtifactOpen | null = null
  measured: QuestionMeasurements = emptyMeasurements()
  measuredKey = ""
  lastShownEv = new Map<string, string>()
  seenClosed: string | null = null
  paneW = 460
  paneH = 0
  weight = DEFAULT_QUESTION_WEIGHT
  lastHasWords = false
  lastWordsCut = false
  lastHasControls = false
  lastExpanded = false

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.cx = cx
    this.feed = new SharedVibestState()
    this.bodies = new ShownBodies()
    this.inputs = new Inputs(cx, (focused) => setPanelFocus("question", focused))

    if (checking()) return

    cx.spawn(async (task) => {
      for (;;) {
        await asks.changed()
        task.notify()
      }
    })
  }

  close(): void {
    setPanelFocus("question", false)
    this.inputs.release()
  }

  private conversationBeside(groups: readonly ProjectGroup[], state: VibestState): SessionRef | null {
    if (checking() || panelMode(liveLayout()) === "panel" || (projectPageKey() !== null && heldConversation() === null))
      return null

    return sessionInFront(groups, state.sessions, panes())?.session.session ?? null
  }

  private readFolder(environmentId: string, projectId: string) {
    const key = `${environmentId}:${projectId}`

    return asks.folders.read(key, (finish) => {
      this.cx.spawn(
        async () => {
          const found = await projectFolder(projectId, environmentId).catch((): null => null)

          finish(found)
          asks.redraw()
        },
        { owner: null },
      )
    })
  }

  private cleanupEvidence(evKey: string): void {
    const slot = this.opened.get(evKey)

    if (slot) {
      if (slot.owned) closeEvidencePanelItem(slot.item)

      this.opened.delete(evKey)
    }

    if (this.pendingOpen?.evKey === evKey) this.pendingOpen = null
  }

  private openPanelEvidence(evKey: string, chipKey: string, file: PanelFile): void {
    const kept = isKeptPanelItem(file)
    const prev = this.opened.get(evKey)

    if (prev && prev.owned && !sameFile(prev.item, file) && listTabOf(prev.item) !== listTabOf(file)) {
      closeEvidencePanelItem(prev.item)
    }

    showPanelFile(file, false)
    this.opened.set(evKey, { chipKey, item: file, owned: !kept })
  }

  private toggleEvidence(state: VibestState, group: ProjectGroup, item: Waiting, ev: Evidence, cx: Context): void {
    const evKey = waitingEvidenceKey(item)
    const chipKey = ev.id
    const current = this.opened.get(evKey)

    if (current && current.chipKey === chipKey && showsPanelItem(current.item)) {
      if (current.owned) closeEvidencePanelItem(current.item)
      else returnToOverviewPanelItem(current.item)

      this.opened.delete(evKey)
      cx.notify()

      return
    }

    const projectId = waitingProjectId(item)

    if (ev.kind.kind === "pull") {
      const member = exactMember(group, item.environmentId, projectId)
      const file = evidencePullFile(ev.kind, item.environmentId, projectId, member?.machine ?? null)

      this.openPanelEvidence(evKey, chipKey, file)
      cx.notify()

      return
    }

    const resolved = resolveEvidenceFile(
      state,
      group,
      item.environmentId,
      projectId,
      ev.kind.path,
      ev.kind.artifact,
      () => this.readFolder(item.environmentId, projectId),
    )

    if (resolved.kind === "loading") {
      this.pendingOpen = {
        evKey,
        chipKey,
        groupKey: group.key,
        environmentId: item.environmentId,
        projectId,
        path: ev.kind.path,
        artifact: ev.kind.artifact,
      }
      cx.notify()

      return
    }

    if (resolved.kind === "unavailable") {
      notify({ title: resolved.why, level: "error" })

      return
    }

    this.openPanelEvidence(evKey, chipKey, resolved.file)
    cx.notify()
  }

  private toggleIssue(item: Waiting, ref: FileIssue, cx: Context): void {
    const evKey = waitingEvidenceKey(item)
    const chipKey = `issue:${ref.environmentId}:${ref.issueId}`
    const current = this.opened.get(evKey)

    if (current && current.chipKey === chipKey && showsPanelItem(current.item)) {
      if (current.owned) closeEvidencePanelItem(current.item)
      else returnToOverviewPanelItem(current.item)

      this.opened.delete(evKey)
      cx.notify()

      return
    }

    this.openPanelEvidence(evKey, chipKey, issueFile(ref.environmentId, ref))
    cx.notify()
  }

  private flushPendingOpen(state: VibestState, group: ProjectGroup): void {
    const pending = this.pendingOpen

    if (!pending || pending.groupKey !== group.key) return

    const resolved = resolveEvidenceFile(
      state,
      group,
      pending.environmentId,
      pending.projectId,
      pending.path,
      pending.artifact,
      () => this.readFolder(pending.environmentId, pending.projectId),
    )

    if (resolved.kind === "loading") return

    this.pendingOpen = null

    if (resolved.kind === "unavailable") {
      notify({ title: resolved.why, level: "error" })

      return
    }

    this.openPanelEvidence(pending.evKey, pending.chipKey, resolved.file)
  }

  private isChipActive(evKey: string, chipKey: string): boolean {
    const slot = this.opened.get(evKey)

    return Boolean(slot && slot.chipKey === chipKey && showsPanelItem(slot.item))
  }

  private scheduleResize(cx: Context): void {
    const naturalH = naturalPaneHeight(this.measured, this.lastHasWords, this.lastWordsCut)

    const next = nextQuestionWeight(this.paneH, naturalH, this.weight, this.lastExpanded, this.lastHasControls)

    if (next === null) return

    this.weight = next
    cx.spawn(async (task) => {
      await task.sleep(0)
      resizeQuestionCard(next)
    })
  }

  private takeClosedForgotten(nextClosed: string | null): void {
    if (this.seenClosed !== null && this.seenClosed !== nextClosed) asks.forget(this.seenClosed)

    this.seenClosed = nextClosed
  }

  render(): Element {
    const t = themeColors()
    const state = this.feed.state
    const { chosen, groups } = panelProject(state)
    const group = chosen?.group ?? null
    const data = hubData()

    if (checking() || !activeInProject() || !group || !data) {
      return div().size_full()
    }

    this.flushPendingOpen(state, group)

    const members = new Set(group.members.map(memberKeyOf))

    const here = ({ environmentId, projectId }: { readonly environmentId: string; readonly projectId: string }) =>
      members.has(`${environmentId}:${projectId}`)

    const open = asks.questions.rows(state, data, this.cx, here)
    const unlisted = new Set(asks.unlisted(open).filter(here))
    const openHere = open.filter(here)
    const items = [...unlisted, ...openHere].sort((a, b) => b.updatedAt - a.updatedAt)
    const listedKeys = items.map(askKey)
    const signalKey = projectQuestionKey(group.key)

    let choice = this.choices.get(group.key) ?? EMPTY_CHOICE

    if (signalKey === null && choice.isOpen) {
      const prevEv = this.lastShownEv.get(group.key)

      if (prevEv) this.cleanupEvidence(prevEv)

      this.lastShownEv.delete(group.key)
      choice = putAwayInQueue(choice, false)
    } else if (signalKey !== null && (!choice.isOpen || choice.key !== signalKey)) {
      choice = selectInQueue(choice, signalKey)
    }

    const step = followQueue(choice, listedKeys, false)

    this.choices.set(group.key, step.choice)

    const currentItem = step.current !== null ? (items.find((each) => askKey(each) === step.current) ?? null) : null

    if (currentItem === null) {
      const prevEv = this.lastShownEv.get(group.key)

      if (prevEv) this.cleanupEvidence(prevEv)

      this.lastShownEv.delete(group.key)
      this.takeClosedForgotten(null)
      this.inputs.release()
      setProjectClosedKey(group.key, null)

      if (signalKey !== null) putAwayProjectQuestion(group.key)
      else syncQuestionCardVisible(false)

      return div().size_full()
    }

    const currentKey = askKey(currentItem)
    const evKey = waitingEvidenceKey(currentItem)
    const prevEv = this.lastShownEv.get(group.key)

    if (prevEv !== undefined && prevEv !== evKey) this.cleanupEvidence(prevEv)

    this.lastShownEv.set(group.key, evKey)

    if (signalKey !== currentKey) selectProjectQuestion(group.key, currentKey)

    const closed = unlisted.has(currentItem) && asks.isClosed(state, currentItem)

    this.takeClosedForgotten(closed ? currentKey : null)
    setProjectClosedKey(group.key, closed ? currentKey : null)

    const expanded = this.expanded.has(currentKey)
    const measureId = `${currentKey}:${expanded ? 1 : 0}`

    if (measureId !== this.measuredKey) {
      this.measuredKey = measureId
      this.measured = emptyMeasurements()
    }

    const panelH = estimatePanelHeight(this.paneH, this.weight)
    const beside = this.conversationBeside(groups, state)

    const selectNext = (nextKey: string, cx: Context): void => {
      this.cleanupEvidence(evKey)
      this.choices.set(group.key, selectInQueue(step.choice, nextKey))
      selectProjectQuestion(group.key, nextKey)
      cx.notify()
    }

    const putAway = (cx: Context): void => {
      this.cleanupEvidence(evKey)
      this.lastShownEv.delete(group.key)
      this.choices.set(group.key, putAwayInQueue(step.choice, false))
      this.takeClosedForgotten(null)
      this.inputs.release()
      putAwayProjectQuestion(group.key)
      cx.notify()
    }

    const built = buildQuestionPane(t, {
      cx: this.cx,
      feed: this.feed,
      state,
      group,
      item: currentItem,
      closed,
      isPage: false,
      beside,
      total: step.total,
      hasPrev: step.prev !== null,
      hasNext: step.next !== null,
      expanded,
      widthPx: Math.max(240, this.paneW - 24),
      scrollAll: false,
      maxHeight: null,
      pulls: [],
      now: Date.now(),
      bodies: this.bodies,
      inputs: this.inputs,
      isEvidenceActive: (ev) => this.isChipActive(evKey, ev.id),
      isIssueActive: (ref) => this.isChipActive(evKey, `issue:${ref.environmentId}:${ref.issueId}`),
      onPrev: (cx) => {
        if (step.prev !== null) selectNext(step.prev, cx)
      },
      onNext: (cx) => {
        if (step.next !== null) selectNext(step.next, cx)
      },
      onPutAway: putAway,
      onToggleExpanded: (cx) => {
        if (!this.expanded.delete(currentKey)) this.expanded.add(currentKey)

        cx.notify()
      },
      onToggleEvidence: (ev, cx) => this.toggleEvidence(state, group, currentItem, ev, cx),
      onStepEvidence: (delta, cx) => {
        const active = built.evidence.find((ev) => this.isChipActive(evKey, ev.id)) ?? null
        const target = nextEvidence(built.evidence, active, delta)

        if (target !== null) this.toggleEvidence(state, group, currentItem, target, cx)
      },
      onToggleIssue: (ref, cx) => this.toggleIssue(currentItem, ref, cx),
      onAnswered: () => {
        this.cleanupEvidence(evKey)
      },
      onMeasure: (part, height, cx) => {
        if (Math.abs(this.measured[part] - height) < 1) return

        this.measured[part] = height
        this.scheduleResize(cx)
      },
    })

    this.lastHasWords = built.props.words !== null
    this.lastWordsCut = built.props.wordsCut
    this.lastHasControls = built.hasControls
    this.lastExpanded = expanded

    const maxH = panelH > 0 ? maxQuestionHeight(panelH, expanded, built.hasControls) : this.paneH
    const availableH = this.paneH > 0 ? Math.min(this.paneH, maxH) : maxH
    const pinnedH = pinnedPaneHeight(this.measured)
    const hasMiddle = built.props.words !== null || built.props.wordsCut || built.props.controls.length > 0
    const scrollAll = shouldScrollAll(availableH, pinnedH, this.measured.controls, hasMiddle)

    return v_flex()
      .size_full()
      .min_h(0)
      .on_size_change((size, cx) => {
        const zoom = Number(settings().zoom ?? 1)
        const w = size.width / zoom
        const h = size.height / zoom

        if (Math.abs(w - this.paneW) < 1 && Math.abs(h - this.paneH) < 1) return

        this.paneW = w
        this.paneH = h
        this.scheduleResize(cx)
        cx.notify()
      })
      .child(questionPane(t, { ...built.props, scrollAll }))
  }
}
