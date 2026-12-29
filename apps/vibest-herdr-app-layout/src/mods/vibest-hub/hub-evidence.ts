import {
  type Comment,
  commentOnDiff,
  commentPlaceInDiff,
  type LinePlace,
  pullAgent,
  pullDiffLayout,
  type PullFilePatch,
  pullLineAt,
  pullReviewKey,
  unsentComments,
} from "@vibest/state/comments"
import { type Evidence, sameEvidenceKind } from "@vibest/state/evidence"
import { githubPull } from "@vibest/state/github-pull"
import { artifactRelPath } from "@vibest/state/panel-data"
import { type FileIssue, fileName } from "@vibest/state/panel-file"
import type { VibestIssue } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import type { VibestSession, VibestState } from "@vibest/state/vibest-model"
import { h_flex, TextareaState, v_flex } from "gpui-base"
import { type AsyncContext, type Context, div, type Element, svg } from "gpui-kit"
import { checking, exec, notify } from "herdr"

import { backButton } from "../../shared/beside.ts"
import { diffLinesUi } from "../../shared/comments-ui.ts"
import { button, readable } from "../../shared/controls.ts"
import { DocViewer } from "../../shared/doc-viewer.ts"
import { resolveEvidenceFile } from "../../shared/evidence-resolve.ts"
import { fileGlyph } from "../../shared/file-badge.ts"
import { GitHub, GitHubNotice, type GitHubPlace, type PullNow } from "../../shared/github.ts"
import { icon, INLINE_ICON } from "../../shared/icon-button.ts"
import { type PullPatch, type PullSection, pullView } from "../../shared/pull-view.ts"
import { ReviewController } from "../../shared/review-controller.ts"
import { sendPullComments } from "../../shared/send-comments.ts"
import { showSession } from "../../shared/session-ui.ts"
import { asks } from "../../shared/shared-asks.ts"
import { BODY, META, TITLE } from "../../shared/text-size.ts"
import type { Theme } from "../../shared/theme-colors.ts"
import {
  CONTROL_INSET_X,
  INLINE_GAP,
  INLINE_GAP_TIGHT,
  PANEL_INSET,
  RADIUS,
  SECTION_GAP,
  TOOLBAR_HEIGHT,
} from "../../shared/tokens.ts"
import { issueOf, projectFolder, sendMessage } from "../../shared/vibest-source.ts"
import { memberWorktreePlace } from "../../shared/worktree-place.ts"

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
      readonly kind: "issue"
      readonly issue: FileIssue
      readonly projectId: string
    }

export const sameHubTarget = (a: HubTarget | null, b: HubTarget | null): boolean => {
  if (a === null || b === null || a.kind !== b.kind) return false

  if (a.kind === "issue" && b.kind === "issue") {
    return a.issue.environmentId === b.issue.environmentId && a.issue.issueId === b.issue.issueId
  }

  if (a.kind === "evidence" && b.kind === "evidence") {
    return (
      a.environmentId === b.environmentId &&
      a.projectId === b.projectId &&
      sameEvidenceKind(a.evidence.kind, b.evidence.kind)
    )
  }

  return false
}

interface LoadedPullPatch extends PullPatch {
  readonly files: readonly PullFilePatch[]
}

const READING_PATCH: LoadedPullPatch = { reading: true, diff: null, files: [] }

class HubPullPage {
  value: PullNow | null = null
  loading = false
  notice = ""
  section: PullSection = "description"
  patch: LoadedPullPatch | null = null
}

const backToolbar = (t: Theme, title: string, onBack: (cx: Context) => void): Element =>
  h_flex()
    .flex_none()
    .h(TOOLBAR_HEIGHT)
    .px(PANEL_INSET)
    .gap(INLINE_GAP_TIGHT)
    .items_center()
    .border_b(1)
    .border_color(t.border)
    .child(backButton(t, "hub-evidence-back", onBack))
    .child(div().flex_1().min_w(0).truncate().text_size(BODY).font_medium().text_color(t.foreground).child(title))

export class HubEvidenceViewer {
  readonly doc = new DocViewer()
  readonly github = new GitHub(exec)
  readonly pulls = new Map<string, HubPullPage>()
  reviews!: ReviewController
  width = 760

  constructor(private readonly cx: AsyncContext) {}

  init(): void {
    this.doc.init(this.cx, () => undefined)
    this.reviews = new ReviewController(
      TextareaState.new({ placeholder: "What is wrong here?", rows: 2 }),
      () => undefined,
    )
  }

  close(): void {
    this.doc.close()
    this.reviews.release()
  }

  reset(): void {
    this.doc.follow(null, this.cx, { actionActive: false, onFocus: () => undefined })
    this.pulls.clear()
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

  private readIssue(environmentId: string, projectId: string, issueId: string) {
    const key = `${environmentId}:${issueId}`

    return asks.issues.read(key, (finish) => {
      this.cx.spawn(
        async () => {
          const found = await issueOf(projectId, environmentId, issueId).catch((): null => null)

          finish(found)
          asks.redraw()
        },
        { owner: null },
      )
    })
  }

  private loadPull(page: HubPullPage, github: GitHubPlace, url: string): void {
    if (page.loading || page.value !== null || page.notice !== "" || checking()) return

    page.loading = true
    this.cx.spawn(async (task) => {
      try {
        page.value = await this.github.pull(github, url)
        page.notice = ""
      } catch (error) {
        page.notice = error instanceof GitHubNotice ? error.message : "Unable to read pull request"
      }

      page.loading = false
      task.notify()
    })
  }

  private loadDiff(page: HubPullPage, github: GitHubPlace, url: string): void {
    if (page.patch !== null || checking()) return

    page.patch = READING_PATCH
    this.cx.spawn(async (task) => {
      try {
        const diff = await this.github.diff(github, url)

        page.patch = { reading: false, ...pullDiffLayout(diff) }
      } catch {
        page.patch = { reading: false, diff: null, files: [] }
      }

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

    if (!place || place.github.length === 0) {
      return v_flex()
        .size_full()
        .min_h(0)
        .child(backToolbar(t, `#${evidence.number}`, onBack))
        .child(
          div()
            .p(PANEL_INSET * 2)
            .text_size(BODY)
            .text_color(t.muted)
            .child(NO_GITHUB),
        )
    }

    const github: GitHubPlace = { on: place.on, cwd: place.root, owners: place.owners, repositories: place.github }
    const key = `${environmentId}:${projectId}:${evidence.url}`
    const page = this.pulls.get(key) ?? new HubPullPage()

    this.pulls.set(key, page)
    this.loadPull(page, github, evidence.url)

    if (page.section === "changes") this.loadDiff(page, github, evidence.url)

    const detail = page.value?.detail ?? null
    const reviewKey = pullReviewKey(evidence.url)

    this.reviews.show(reviewKey)
    const files = page.patch?.files ?? []

    const rowOf = (comment: Comment) => {
      if (comment.anchor.kind !== "line") return null

      const match = files.find((file) => file.path === comment.anchor.path)

      if (!match) return null

      const placeHit = commentPlaceInDiff(comment, match.lines)

      return placeHit === null ? null : { row: match.offset + placeHit.index, place: placeHit }
    }

    const placeOf = (comment: Comment): LinePlace | null => {
      if (comment.anchor.kind !== "line") return null

      const match = files.find((file) => file.path === comment.anchor.path)

      return match ? commentPlaceInDiff(comment, match.lines) : null
    }

    const fallbackAgent = detail ? pullAgent(group, page.value?.isCrossRepository ? "" : detail.head, null) : null

    const comments = detail
      ? this.reviews.ui({
          state,
          sessions: group.sessions,
          fallbackAgent,
          openSessionKey: null,
          placeOf,
          showEditorInBar: true,
          onOpen: (_comment, cx) => {
            page.section = "changes"
            this.loadDiff(page, github, evidence.url)
            cx.notify()
          },
          onEdit: (id, cx) => {
            page.section = "changes"
            this.reviews.edit(id)
            cx.notify()
          },
          onSend: (agent: VibestSession, cx: Context) => {
            if (this.reviews.sending || this.reviews.review.writing !== null) return

            const went = unsentComments(this.reviews.review)

            if (went.length === 0) return

            this.reviews.sending = true
            this.cx.spawn(async (task) => {
              const refused = await sendPullComments(
                { number: detail.number, title: detail.title, head: detail.head },
                went,
                files,
                () => this.github.diff(github, evidence.url),
                (fresh) => {
                  page.patch = { reading: false, ...fresh }
                },
                async (message) => {
                  await sendMessage(agent.session, message)
                  this.reviews.sent(reviewKey, went)
                  showSession(agent, group)
                },
              )

              if (refused !== null) notify({ title: refused, level: "error" })

              this.reviews.sending = false
              task.notify()
            })
            cx.notify()
          },
        })
      : null

    const lines =
      page.section === "changes" && page.patch?.diff
        ? diffLinesUi(t, this.reviews.lineMarks(rowOf), (index, cx) => {
            if (
              this.reviews.pressLine(index, {
                rowOf,
                createAt: (at) => {
                  const found = pullLineAt(files, at)

                  return found === null ? null : commentOnDiff(found.path, found.lines, found.index)
                },
              })
            ) {
              cx.notify()
            }
          })
        : undefined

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
        if (Math.abs(w - this.width) < 1) return

        this.width = w
        cx.notify()
      },
      select: (section, cx) => {
        page.section = section

        if (section === "changes") this.loadDiff(page, github, evidence.url)

        cx.notify()
      },
      refresh: (cx) => {
        page.value = null
        page.notice = ""
        page.patch = null
        this.loadPull(page, github, evidence.url)
        cx.notify()
      },
    })
  }

  private renderIssue(
    t: Theme,
    ref: FileIssue,
    projectId: string,
    issue: VibestIssue | null,
    loading: boolean,
    onBack: (cx: Context) => void,
    onOpenTarget: (target: HubTarget, cx: Context) => void,
  ): Element {
    const header = backToolbar(t, `I-${ref.number}`, onBack)

    if (loading && issue === null) {
      return v_flex()
        .size_full()
        .min_h(0)
        .child(header)
        .child(
          div()
            .p(PANEL_INSET * 2)
            .text_size(BODY)
            .text_color(t.muted)
            .child("Loading…"),
        )
    }

    if (issue === null) {
      return v_flex()
        .size_full()
        .min_h(0)
        .child(header)
        .child(
          div()
            .p(PANEL_INSET * 2)
            .text_size(BODY)
            .text_color(t.muted)
            .child("This issue is not available."),
        )
    }

    const artifactRows = issue.artifacts.map((raw, index) => {
      const pull = githubPull(raw)
      const rel = pull === null ? artifactRelPath(raw) : null
      const label = pull !== null ? `#${pull.number}` : rel !== null ? fileName(rel) : raw

      const target: HubTarget | null =
        pull !== null
          ? {
              kind: "evidence",
              environmentId: ref.environmentId,
              projectId,
              evidence: {
                kind: { kind: "pull", url: raw.trim(), repository: pull.repository, number: Number(pull.number) },
                label,
                detail: raw.trim(),
                id: `issue-pull-${pull.number}`,
                issue: ref,
              },
            }
          : rel !== null
            ? {
                kind: "evidence",
                environmentId: ref.environmentId,
                projectId,
                evidence: {
                  kind: { kind: "document", path: rel, artifact: true },
                  label,
                  detail: `artifacts/${rel}`,
                  id: `issue-doc-${index}`,
                  issue: ref,
                },
              }
            : null

      const mark =
        pull !== null
          ? svg(icon("pull-request")).size(INLINE_ICON).flex_none().text_color(t.muted)
          : fileGlyph(t, label)

      if (target === null) {
        return h_flex()
          .gap(INLINE_GAP)
          .px(CONTROL_INSET_X)
          .py(INLINE_GAP_TIGHT)
          .items_center()
          .child(mark)
          .child(div().text_size(BODY).text_color(t.muted).child(label))
      }

      return button(`hub-issue-art-${index}`, label)
        .w_full()
        .px(CONTROL_INSET_X)
        .py(INLINE_GAP_TIGHT)
        .gap(INLINE_GAP)
        .items_center()
        .rounded(RADIUS)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_click((_e, cx) => onOpenTarget(target, cx))
        .child(mark)
        .child(div().flex_1().min_w(0).truncate().text_size(BODY).text_color(t.foreground).child(label))
    })

    return v_flex()
      .size_full()
      .min_h(0)
      .child(header)
      .child(
        v_flex()
          .id(`hub-issue-body-${issue.issueId}`)
          .flex_1()
          .min_h(0)
          .overflow_y_scrollbar()
          .p(PANEL_INSET * 2)
          .gap(SECTION_GAP)
          .child(
            div().text_size(TITLE).font_semibold().text_color(t.foreground).child(`I-${issue.number} · ${issue.title}`),
          )
          .child(readable("hub-issue-status", issue.status.replaceAll("_", " ")).text_size(META).text_color(t.muted))
          .when(artifactRows.length > 0, (el) =>
            el.child(
              v_flex()
                .w_full()
                .gap(INLINE_GAP_TIGHT)
                .child(div().text_size(META).font_medium().text_color(t.muted).child("Files & pull requests"))
                .children(artifactRows),
            ),
          ),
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
    onOpenTarget: (next: HubTarget, cx: Context) => void,
  ): Element {
    if (target.kind === "issue") {
      const entry = this.readIssue(target.issue.environmentId, target.projectId, target.issue.issueId)

      return this.renderIssue(t, target.issue, target.projectId, entry.value, entry.loading, onBack, onOpenTarget)
    }

    if (group === null) {
      return v_flex()
        .size_full()
        .min_h(0)
        .child(backToolbar(t, target.evidence.label, onBack))
        .child(
          div()
            .p(PANEL_INSET * 2)
            .text_size(BODY)
            .text_color(t.muted)
            .child("This project is not available."),
        )
    }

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

    if (resolved.kind === "loading") {
      return v_flex()
        .size_full()
        .min_h(0)
        .child(backToolbar(t, target.evidence.label, onBack))
        .child(
          div()
            .p(PANEL_INSET * 2)
            .text_size(BODY)
            .text_color(t.muted)
            .child("Loading…"),
        )
    }

    if (resolved.kind === "unavailable") {
      return v_flex()
        .size_full()
        .min_h(0)
        .child(backToolbar(t, target.evidence.label, onBack))
        .child(
          div()
            .p(PANEL_INSET * 2)
            .text_size(BODY)
            .text_color(t.muted)
            .child(resolved.why),
        )
    }

    this.doc.follow(resolved.file, this.cx, { actionActive: false, onFocus: () => undefined })

    return this.doc.render(t, resolved.file, { kind: "back", onBack }, () => undefined, undefined, {
      state,
      groups,
      currentGroup: group,
      issues,
      openSessionKey: null,
    })
  }
}
