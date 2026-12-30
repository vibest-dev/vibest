import { pullAgent } from "@vibest/state/comments"
import { type Evidence, sameEvidenceKind } from "@vibest/state/evidence"
import type { PanelFile } from "@vibest/state/panel-file"
import type { VibestIssue } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import type { VibestState } from "@vibest/state/vibest-model"
import { h_flex, TextareaState, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element } from "gpui-kit"
import { checking, exec, settings } from "herdr"

import { backButton } from "../../shared/beside.ts"
import { DocViewer } from "../../shared/doc-viewer.ts"
import { memberWorktreePlace, resolveEvidenceFile } from "../../shared/evidence-resolve.ts"
import { GitHub, GitHubNotice, type GitHubPlace, type PullNow } from "../../shared/github.ts"
import { type LoadedPullPatch, loadPullPatch, pullReviewUi, READING_PATCH } from "../../shared/pull-comments.ts"
import { type PullSection, pullView } from "../../shared/pull-view.ts"
import { ReviewController } from "../../shared/review-controller.ts"
import { asks } from "../../shared/shared-asks.ts"
import { BODY } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import { INLINE_GAP_TIGHT, PANEL_INSET, TOOLBAR_HEIGHT } from "../../shared/tokens.ts"
import { projectFolder } from "../../shared/vibest-source.ts"

const NO_GITHUB =
  "No repository of this project has a GitHub remote. Add one with git remote add to see its pull requests."

export type HubTarget =
  | {
      readonly kind: "evidence"
      readonly evidence: Evidence
      readonly environmentId: string
      readonly projectId: string
    }
  | {
      readonly kind: "file"
      readonly file: PanelFile
    }

export const sameHubTarget = (a: HubTarget | null, b: HubTarget | null): boolean => {
  if (a === null || b === null || a.kind !== b.kind) return false

  if (a.kind === "evidence" && b.kind === "evidence") {
    return (
      a.environmentId === b.environmentId &&
      a.projectId === b.projectId &&
      sameEvidenceKind(a.evidence.kind, b.evidence.kind)
    )
  }

  return a.kind === "file" && b.kind === "file" && a.file.path === b.file.path && a.file.on === b.file.on
}

class HubPullPage {
  value: PullNow | null = null
  loading = false
  notice = ""
  section: PullSection = "description"
  patch: LoadedPullPatch | null = null
}

const backMessage = (t: Theme, title: string, message: string, onBack: (cx: Context) => void): Element =>
  v_flex()
    .size_full()
    .min_h(0)
    .child(
      h_flex()
        .flex_none()
        .h(TOOLBAR_HEIGHT)
        .px(PANEL_INSET)
        .gap(INLINE_GAP_TIGHT)
        .items_center()
        .border_b(1)
        .border_color(t.border)
        .child(backButton(t, "hub-evidence-back", onBack))
        .child(div().flex_1().min_w(0).truncate().text_size(BODY).font_medium().text_color(t.foreground).child(title)),
    )
    .child(
      div()
        .p(PANEL_INSET * 2)
        .text_size(BODY)
        .text_color(t.muted)
        .child(message),
    )

export class HubEvidenceViewer {
  readonly doc = new DocViewer()
  readonly github = new GitHub(exec)
  readonly pulls = new Map<string, HubPullPage>()
  reviews!: ReviewController
  width = 760
  private docFocused = false
  private reviewFocused = false

  constructor(private readonly cx: AsyncContext) {}

  init(): void {
    this.doc.init(this.cx, (focused) => {
      this.docFocused = focused
    })
    this.reviews = new ReviewController(
      TextareaState.new({ placeholder: "What is wrong here?", rows: 2 }),
      (focused) => {
        this.reviewFocused = focused
      },
    )
  }

  get focused(): boolean {
    return this.doc.focused || this.docFocused || this.reviewFocused
  }

  close(): void {
    this.doc.close()
    this.reviews.release()
  }

  reset(): void {
    this.doc.follow(null, this.cx, {
      actionActive: false,
      onFocus: (focused) => {
        this.docFocused = focused
      },
    })
    this.pulls.clear()
  }

  private readFolder(environmentId: string, projectId: string) {
    return asks.folders.read(`${environmentId}:${projectId}`, (finish) => {
      this.cx.spawn(
        async () => {
          finish(await projectFolder(projectId, environmentId).catch((): null => null))
          asks.redraw()
        },
        { owner: null },
      )
    })
  }

  private loadPull(page: HubPullPage, github: GitHubPlace, repository: string, number: number): void {
    if (page.loading || page.value !== null || page.notice !== "" || checking()) return

    page.loading = true
    this.cx.spawn(async (task) => {
      try {
        page.value = await this.github.pull(github, repository, number)
        page.notice = ""
      } catch (error) {
        page.notice = error instanceof GitHubNotice ? error.message : "Unable to read pull request"
      }

      page.loading = false
      task.notify()
    })
  }

  private renderPull(
    t: Theme,
    state: VibestState,
    group: ProjectGroup,
    environmentId: string,
    projectId: string,
    evidence: Extract<Evidence["kind"], { kind: "pull" }>,
    onBack: (cx: Context) => void,
  ): Element {
    const place = memberWorktreePlace(group, environmentId, projectId)

    if (!place || place.github.length === 0) return backMessage(t, `#${evidence.number}`, NO_GITHUB, onBack)

    const github: GitHubPlace = { on: place.on, cwd: place.root, owners: place.owners, repositories: place.github }
    const key = `${environmentId}:${projectId}:${evidence.url}`
    const page = this.pulls.get(key) ?? new HubPullPage()

    this.pulls.set(key, page)
    this.loadPull(page, github, evidence.repository, evidence.number)

    if (page.section === "changes")
      loadPullPatch(this.cx, this.github, github, evidence.repository, evidence.number, page)

    const detail = page.value?.detail ?? null
    const fallbackAgent = detail ? pullAgent(group, page.value?.isCrossRepository ? "" : detail.head, null) : null

    const { comments, lines } = pullReviewUi({
      t,
      cx: this.cx,
      state,
      group,
      detail,
      url: evidence.url,
      repository: evidence.repository,
      github: this.github,
      place: github,
      page,
      reviews: this.reviews,
      fallbackAgent,
      openSessionKey: null,
      onShowChanges: () => loadPullPatch(this.cx, this.github, github, evidence.repository, evidence.number, page),
    })

    return pullView(t, {
      now: Date.now(),
      url: evidence.url,
      number: evidence.number,
      state: detail?.state ?? "open",
      detail,
      notice: page.notice,
      step: null,
      follow: null,
      refused: null,
      startAgent: () => undefined,
      section: page.section,
      patch: page.patch ?? READING_PATCH,
      lines,
      comments,
      width: this.width,
      edge: { kind: "back", onBack },
      resize: (w, cx) => {
        const room = w / Number(settings().zoom ?? 1)

        if (Math.abs(room - this.width) < 1) return

        this.width = room
        cx.notify()
      },
      select: (section, cx) => {
        page.section = section

        if (section === "changes")
          loadPullPatch(this.cx, this.github, github, evidence.repository, evidence.number, page)

        cx.notify()
      },
      refresh: (cx) => {
        page.value = null
        page.notice = ""
        page.patch = null
        this.loadPull(page, github, evidence.repository, evidence.number)
        cx.notify()
      },
    })
  }

  private renderFile(
    t: Theme,
    state: VibestState,
    groups: readonly ProjectGroup[],
    group: ProjectGroup | null,
    issues: readonly VibestIssue[],
    file: PanelFile,
    onBack: (cx: Context) => void,
    onOpenTarget: (next: HubTarget, cx?: Context) => void,
  ): Element {
    const onFocus = (focused: boolean): void => {
      this.docFocused = focused
    }

    this.doc.follow(file, this.cx, { actionActive: false, onFocus })

    return this.doc.render(
      t,
      file,
      { kind: "back", onBack },
      onFocus,
      undefined,
      { state, groups, currentGroup: group, issues, openSessionKey: null },
      (next) => onOpenTarget({ kind: "file", file: next }),
    )
  }

  render(
    t: Theme,
    state: VibestState,
    groups: readonly ProjectGroup[],
    group: ProjectGroup | null,
    issues: readonly VibestIssue[],
    target: HubTarget,
    onBack: (cx: Context) => void,
    onOpenTarget: (next: HubTarget, cx?: Context) => void,
  ): Element {
    if (target.kind === "file") {
      return this.renderFile(t, state, groups, group, issues, target.file, onBack, onOpenTarget)
    }

    if (group === null) return backMessage(t, target.evidence.label, "This project is not available.", onBack)

    if (target.evidence.kind.kind === "pull") {
      return this.renderPull(t, state, group, target.environmentId, target.projectId, target.evidence.kind, onBack)
    }

    const resolved = resolveEvidenceFile(
      state,
      group,
      target.environmentId,
      target.projectId,
      target.evidence.kind.path,
      target.evidence.kind.artifact,
      () => this.readFolder(target.environmentId, target.projectId),
    )

    if (resolved.kind === "loading") return backMessage(t, target.evidence.label, "Loading…", onBack)

    if (resolved.kind === "unavailable") return backMessage(t, target.evidence.label, resolved.why, onBack)

    return this.renderFile(t, state, groups, group, issues, resolved.file, onBack, onOpenTarget)
  }
}
