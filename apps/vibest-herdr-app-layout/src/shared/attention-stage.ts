import type { Project } from "@vibest/schema/project"
import type { Waiting } from "@vibest/state/asked"
import { type AttentionLink, attentionLink, type AttentionLinkKind } from "@vibest/state/attention-links"
import { pullAgent, textLineOffsetsForRange } from "@vibest/state/comments"
import { IssueDetails, issueParts } from "@vibest/state/issues"
import { fullDate } from "@vibest/state/library"
import { issueTone } from "@vibest/state/panel-data"
import type { FileIssue } from "@vibest/state/panel-file"
import { issueLabel, type VibestIssue } from "@vibest/state/project-focus"
import type { ProjectGroup } from "@vibest/state/project-groups"
import type { PullDetail, PullRow } from "@vibest/state/pulls"
import { isDisconnected, type IssueUpdate, relativeTime, type VibestState } from "@vibest/state/vibest-model"
import { h_flex, TextareaState, v_flex } from "gpui-base"
import { type AsyncContext, type Color, type Context, div, type Element, image, svg } from "gpui-kit"
import { appHome, checking, exec, notify, settings } from "herdr"

import {
  type AttentionFilePlan,
  attentionFilePlan,
  FIND_CONFINED_SCRIPT,
  linkDisplayName,
  memberWorktreePlace,
  parseConfinedFileOutput,
  resolveIssueLink,
  type ResolvedAttentionFile,
} from "./attention-links-resolve.ts"
import { askKey } from "./attention-selection.ts"
import { matchesTargetLink, type OpenTarget, type OpenThing } from "./attention-state.ts"
import { tintedBadge } from "./card.ts"
import { readable, button } from "./controls.ts"
import { DocViewer } from "./doc-viewer.ts"
import { GitHub, GitHubNotice, type GitHubPlace, type PullNow } from "./github.ts"
import { BADGE_ICON, CHROME_ICON, icon, INLINE_ICON, inlineIconButton } from "./icon-button.ts"
import type { ActionIcon } from "./icons.ts"
import { copyPreview, previewCachePath } from "./image-preview.ts"
import { issueSections, issueStatusIcon } from "./issue-body.ts"
import type { LookupEntry } from "./keyed-lookup.ts"
import { type LoadedPullPatch, loadPullPatch, pullReviewUi, READING_PATCH } from "./pull-comments.ts"
import { type PullSection, pullView } from "./pull-view.ts"
import { ReviewController } from "./review-controller.ts"
import { plain } from "./selectable-text.ts"
import { asks } from "./shared-asks.ts"
import { BODY, META, TITLE } from "./text-size.ts"
import { pullToneColor, type Theme } from "./theme-colors.ts"
import { CONTROL_INSET_X, INLINE_GAP, INLINE_GAP_TIGHT, PAGE_CARD_RADIUS, RADIUS, SECTION_GAP } from "./tokens.ts"
import { issueOf, projectIssues } from "./vibest-source.ts"

const CARD_MAX_W = 640
const HANDLE_H = 44
const THUMB_W = 56
const THUMB_H = 40
const THUMB_INNER_W = 52
const THUMB_INNER_H = 36
const ISSUE_READ_MAX = 680

const NO_GITHUB =
  "No repository of this project has a GitHub remote. Add one with git remote add to see its pull requests."

const waitingProjectId = (item: Waiting): string => ("agent" in item ? item.agent.session.projectId : item.projectId)

const openLocalFile = async (filePath: string): Promise<void> => {
  await exec("sh", ["-c", 'open "$1" 2>/dev/null || xdg-open "$1"', "open-html", filePath]).catch(
    (): undefined => undefined,
  )
}

export const linkIconName = (kind: AttentionLinkKind): ActionIcon => {
  switch (kind) {
    case "page":
    case "web":
      return "globe"
    case "picture":
      return "image"
    case "document":
      return "file-text"
    case "pull":
      return "pull-request"
    case "issue":
      return "circle-check"
  }
}

export const stageMessage = (words: string, tone: Color): Element =>
  v_flex()
    .id("attention-stage-message")
    .w_full()
    .p(16)
    .text_size(BODY)
    .text_color(tone)
    .child(plain("attention-stage-note", words))

class AttentionPullPage {
  value: PullNow | null = null
  loading = false
  notice = ""
  section: PullSection = "description"
  patch: LoadedPullPatch | null = null
}

interface FileLookupState {
  readonly key: string
  result: ResolvedAttentionFile
}

export type FolderReader = (environmentId: string, projectId: string) => LookupEntry<Project.Folder>

export class AttentionStageViewer {
  readonly doc = new DocViewer()
  readonly github = new GitHub(exec)
  readonly pulls = new Map<string, AttentionPullPage>()
  readonly reviews: ReviewController
  private readonly issueDetails = new IssueDetails()
  private readonly fetchedIssues = new Map<string, VibestIssue | null>()
  private readonly fetchedLists = new Set<string>()
  private readonly issueEndedOpen = new Set<string>()
  private readonly thumbCache = new Map<string, string | null>()
  private readonly thumbLoading = new Set<string>()
  private fileLookup: FileLookupState | null = null
  private pendingLineJump: { readonly fileKey: string; readonly line: number; readonly jumpKey: string } | null = null
  private jumpedTo: string | null = null
  private pullWidth = 640
  private docFocused = false
  private reviewFocused = false

  constructor(
    private readonly cx: AsyncContext,
    private readonly onFocusChange: () => void,
  ) {
    this.doc.init(cx, (focused) => {
      this.docFocused = focused
      this.onFocusChange()
    })
    this.reviews = new ReviewController(TextareaState.new({ placeholder: "What is wrong here?", rows: 2 }), (on) => {
      this.reviewFocused = on
      this.onFocusChange()
    })
  }

  get focused(): boolean {
    return this.docFocused || this.doc.focused || this.reviewFocused
  }

  close(): void {
    this.doc.close()
    this.reviews.release()
  }

  clearLookup(): void {
    this.fileLookup = null
    this.pendingLineJump = null
    this.jumpedTo = null
  }

  reset(): void {
    this.clearLookup()
    this.doc.follow(null, this.cx, {
      actionActive: false,
      onFocus: (focused) => {
        this.docFocused = focused
        this.onFocusChange()
      },
    })
  }

  loadedPull(environmentId: string, projectId: string, url: string): PullDetail | null {
    return this.pulls.get(`${environmentId}:${projectId}:${url}`)?.value?.detail ?? null
  }

  lookupIssueById(
    environmentId: string,
    projectId: string,
    issueId: string,
    knownIssues: readonly VibestIssue[],
    feedIssues: readonly IssueUpdate[],
  ): VibestIssue | null {
    const update = feedIssues.find((u) => u.environmentId === environmentId && u.issueId === issueId)

    if (update) return update

    const fromProject = knownIssues.find((issue) => issue.issueId === issueId && issue.projectId === projectId)

    if (fromProject) return fromProject

    const cacheKey = `${environmentId}:${issueId}`

    if (this.fetchedIssues.has(cacheKey)) return this.fetchedIssues.get(cacheKey) ?? null

    const askedEntry = asks.issues.peek(cacheKey)

    if (askedEntry && !askedEntry.loading && askedEntry.value !== null) return askedEntry.value

    if (!checking()) {
      this.fetchedIssues.set(cacheKey, null)
      this.cx.spawn(async (task) => {
        const fetched = await issueOf(projectId, environmentId, issueId).catch((): null => null)

        this.fetchedIssues.set(cacheKey, fetched)
        task.notify()
      })
    }

    return null
  }

  allKnownIssues(
    environmentId: string,
    projectId: string,
    ctxIssues: readonly VibestIssue[],
    feedIssues: readonly IssueUpdate[],
  ): VibestIssue[] {
    const byId = new Map<string, VibestIssue>()

    for (const issue of ctxIssues) {
      if (issue.projectId === projectId) byId.set(issue.issueId, issue)
    }

    for (const [key, issue] of this.fetchedIssues) {
      if (issue !== null && key.startsWith(`${environmentId}:`) && issue.projectId === projectId) {
        byId.set(issue.issueId, issue)
      }
    }

    for (const update of feedIssues) {
      if (update.environmentId === environmentId && update.projectId === projectId) byId.set(update.issueId, update)
    }

    return [...byId.values()]
  }

  private async probeFile(
    plan: Extract<AttentionFilePlan, { kind: "probe" }>,
    name: string,
    target: string,
    withLine: boolean,
  ): Promise<ResolvedAttentionFile> {
    try {
      const result = await exec("sh", ["-c", FIND_CONFINED_SCRIPT, name, ...plan.roots, "--", ...plan.candidates], {
        on: plan.on,
      })

      return parseConfinedFileOutput(
        result.stdout,
        target,
        plan.on,
        plan.projectDir,
        plan.groupLabel,
        withLine ? plan.lineStart : null,
      )
    } catch (cause) {
      return { kind: "unavailable", why: cause instanceof Error ? cause.message : "Cannot reach machine" }
    }
  }

  openHtmlInBrowser(
    state: VibestState,
    group: ProjectGroup | null,
    item: Waiting,
    sessionDir: string | null,
    target: string,
    knownFolder: { readonly folder: Project.Folder | null; readonly memberKey: string | null } | undefined,
    cx: Context,
  ): void {
    const projectId = waitingProjectId(item)

    this.cx.spawn(async () => {
      const folder = isDisconnected(state, item.environmentId)
        ? null
        : await asks.loadFolder(this.cx, item.environmentId, projectId, knownFolder)

      const plan = attentionFilePlan(state, group, item.environmentId, projectId, sessionDir, target, () => ({
        loading: false,
        value: folder,
      }))

      if (plan.kind !== "probe") {
        notify({ title: plan.kind === "loading" ? "Loading project folder" : plan.why, level: "error" })

        return
      }

      const resolved = await this.probeFile(plan, "attention-page", target, false)

      if (resolved.kind !== "ready") {
        notify({ title: resolved.kind === "missing" ? resolved.why : "Cannot open file", level: "error" })

        return
      }

      if (resolved.file.on === null) {
        await openLocalFile(resolved.file.path)

        return
      }

      const cached = previewCachePath(resolved.file)
      const dest = `${appHome()}/${cached}`
      const err = await copyPreview(exec, resolved.file, dest).catch(() => "Unable to open remote page")

      if (err !== "") notify({ title: err, level: "error" })
      else await openLocalFile(dest)
    })
    cx.notify()
  }

  thumbPathFor(
    state: VibestState,
    group: ProjectGroup | null,
    item: Waiting,
    sessionDir: string | null,
    link: AttentionLink,
    readFolder: FolderReader,
  ): string | null {
    if (link.kind !== "picture" || checking()) return null

    const projectId = waitingProjectId(item)

    const plan = attentionFilePlan(state, group, item.environmentId, projectId, sessionDir, link.target, () =>
      readFolder(item.environmentId, projectId),
    )

    if (plan.kind !== "probe") return null

    const cacheKey = `${plan.on ?? ""}|${plan.roots.join("\n")}|${link.target}`

    if (this.thumbCache.has(cacheKey)) return this.thumbCache.get(cacheKey) ?? null

    if (this.thumbLoading.has(cacheKey)) return null

    this.thumbLoading.add(cacheKey)
    this.cx.spawn(async (task) => {
      const resolved = await this.probeFile(plan, "attention-thumb", link.target, false)

      if (resolved.kind !== "ready") {
        this.thumbCache.set(cacheKey, null)
        this.thumbLoading.delete(cacheKey)

        return
      }

      const cached = previewCachePath(resolved.file)
      const err = await copyPreview(exec, resolved.file, `${appHome()}/${cached}`).catch(() => "failed")

      this.thumbCache.set(cacheKey, err === "" ? cached : null)
      this.thumbLoading.delete(cacheKey)
      task.notify()
    })

    return null
  }

  private ensureFileLookup(
    state: VibestState,
    group: ProjectGroup | null,
    item: Waiting,
    sessionDir: string | null,
    link: AttentionLink,
    readFolder: FolderReader,
  ): ResolvedAttentionFile {
    const projectId = waitingProjectId(item)

    const plan = attentionFilePlan(state, group, item.environmentId, projectId, sessionDir, link.target, () =>
      readFolder(item.environmentId, projectId),
    )

    if (plan.kind !== "probe") return plan

    const lookupKey = `${askKey(item)}|${link.target}|${plan.on ?? ""}|${plan.roots.join("\n")}`

    if (this.fileLookup?.key === lookupKey) return this.fileLookup.result

    const entry: FileLookupState = { key: lookupKey, result: { kind: "loading" } }

    this.fileLookup = entry

    if (!checking()) {
      this.cx.spawn(async (task) => {
        const resolved = await this.probeFile(plan, "attention-link", link.target, true)

        if (this.fileLookup !== entry) return

        entry.result = resolved
        task.notify()
      })
    }

    return entry.result
  }

  private ensureProjectIssuesLoaded(environmentId: string, projectId: string): void {
    const listKey = `${environmentId}:${projectId}`

    if (this.fetchedLists.has(listKey) || checking()) return

    this.fetchedLists.add(listKey)
    this.cx.spawn(async (task) => {
      const list = await projectIssues(projectId, environmentId).catch((): VibestIssue[] => [])

      for (const issue of list) this.fetchedIssues.set(`${environmentId}:${issue.issueId}`, issue)

      task.notify()
    })
  }

  private loadPull(page: AttentionPullPage, github: GitHubPlace, repository: string, number: number): void {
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

  renderContent(
    t: Theme,
    opts: {
      readonly state: VibestState
      readonly groups: readonly ProjectGroup[]
      readonly group: ProjectGroup | null
      readonly item: Waiting
      readonly sessionDir: string | null
      readonly disconnected: boolean
      readonly target: OpenTarget
      readonly knownIssues: readonly VibestIssue[]
      readonly feedIssues: readonly IssueUpdate[]
      readonly pulls: readonly PullRow[]
      readonly now: number
      readonly readFolder: FolderReader
      onOpenLink(link: AttentionLink, cx: Context): void
    },
  ): Element {
    const { state, groups, group, item, target, knownIssues, feedIssues, pulls, now } = opts
    const projectId = waitingProjectId(item)

    const openIssueViewer = (ref: FileIssue): Element => {
      const issue = this.lookupIssueById(ref.environmentId, projectId, ref.issueId, knownIssues, feedIssues)

      if (issue === null) return stageMessage("Loading issue…", t.muted)

      this.issueDetails.setSessions(state)

      const parts = issueParts(issue, {
        live: this.issueDetails.live,
        past: this.issueDetails.past,
        headings: this.issueDetails.headings,
        pulls,
      })

      const tone = t[issueTone(issue.status)] ?? t.muted
      const badge = tintedBadge(t, tone, issueLabel(issue.status), issueStatusIcon(t, issue.status, BADGE_ICON))

      const sections = issueSections(t, {
        prefix: "att-issue",
        issueId: issue.issueId,
        parts,
        endedOpen: this.issueEndedOpen.has(issue.issueId),
        now,
        toggleEnded: (cx) => {
          if (!this.issueEndedOpen.delete(issue.issueId)) this.issueEndedOpen.add(issue.issueId)

          cx.notify()
        },
        openFile: (rel, cx) => {
          const link = attentionLink(`artifacts/${rel}`)

          if (link) opts.onOpenLink(link, cx)
        },
        openPull: (url, cx) => {
          const link = attentionLink(url)

          if (link) opts.onOpenLink(link, cx)
          else cx.open_url(url)
        },
      })

      return v_flex()
        .id(`att-issue-page-${issue.issueId}`)
        .size_full()
        .min_h(0)
        .overflow_y_scrollbar()
        .px(8)
        .py(12)
        .child(
          v_flex()
            .w_full()
            .max_w(ISSUE_READ_MAX)
            .gap(SECTION_GAP * 2)
            .child(
              v_flex()
                .w_full()
                .px(CONTROL_INSET_X)
                .gap(INLINE_GAP)
                .child(
                  h_flex()
                    .items_center()
                    .gap(INLINE_GAP)
                    .child(badge)
                    .child(div().text_size(META).text_color(t.muted).child(`I-${issue.number}`)),
                )
                .child(
                  div()
                    .w_full()
                    .whitespace_normal()
                    .text_size(TITLE)
                    .font_semibold()
                    .text_color(t.foreground)
                    .child(issue.title),
                )
                .child(
                  div()
                    .w_full()
                    .whitespace_normal()
                    .text_size(META)
                    .text_color(t.muted)
                    .child(`Changed ${relativeTime(issue.updatedAt, now)} · Made on ${fullDate(issue.createdAt)}`),
                ),
            )
            .children(sections)
            .when(sections.length === 0, (el) =>
              el.child(
                readable("att-issue-empty", "No agent, file or pull request yet.")
                  .px(CONTROL_INSET_X)
                  .text_size(BODY)
                  .text_color(t.muted),
              ),
            ),
        )
    }

    if (target.kind === "issue") return openIssueViewer(target.issue)

    const { link } = target

    if (link.kind === "document" || link.kind === "picture") {
      const resolved = this.ensureFileLookup(state, group, item, opts.sessionDir, link, opts.readFolder)

      if (resolved.kind === "loading") return stageMessage("Loading file…", t.muted)

      if (resolved.kind === "missing") return stageMessage(resolved.why, t.muted)

      if (resolved.kind === "unavailable") return stageMessage(resolved.why, opts.disconnected ? t.blocked : t.muted)

      const fileKey = `${resolved.file.on ?? ""}:${resolved.file.path}`
      const jumpKey = resolved.lineStart === null ? null : `${fileKey}:${resolved.lineStart}`

      const sameOpenFile =
        this.doc.page.file !== null &&
        this.doc.page.file.on === resolved.file.on &&
        this.doc.page.file.path === resolved.file.path

      if (resolved.lineStart !== null && jumpKey !== null && jumpKey !== this.jumpedTo) {
        if (sameOpenFile && this.doc.page.loaded.state !== null) {
          const targetLine = resolved.lineStart

          this.jumpedTo = jumpKey
          this.pendingLineJump = null

          if (!checking()) {
            this.cx.spawn(async (task) => {
              await task.sleep(0)

              const editor = this.doc.page.loaded.state

              if (editor === null || this.jumpedTo !== jumpKey) return

              const offsets = textLineOffsetsForRange(editor.value(), { start: targetLine, end: targetLine })

              if (offsets !== null) this.doc.selectEditorRange(offsets, false)

              task.notify()
            })
          }
        } else {
          this.pendingLineJump = { fileKey, line: resolved.lineStart, jumpKey }
        }
      }

      const onFocus = (focused: boolean): void => {
        this.docFocused = focused
        this.onFocusChange()
      }

      this.doc.follow(resolved.file, this.cx, {
        actionActive: false,
        onFocus,
        onTurn: () => {
          const jump = this.pendingLineJump
          const editor = this.doc.page.loaded.state

          if (jump !== null && jump.fileKey === fileKey && editor !== null) {
            const offsets = textLineOffsetsForRange(editor.value(), { start: jump.line, end: jump.line })

            if (offsets !== null) this.doc.selectEditorRange(offsets, false)

            this.jumpedTo = jump.jumpKey
            this.pendingLineJump = null
          }
        },
      })

      return this.doc.view(t, "attention-doc", {
        comments: { state, groups, currentGroup: group, issues: knownIssues, openSessionKey: null },
      })
    }

    if (link.kind === "pull" && link.repository !== undefined && link.number !== undefined) {
      if (group === null) return stageMessage("This project is not available.", t.muted)

      const repo = link.repository
      const pullNumber = link.number
      const place = memberWorktreePlace(group, item.environmentId, projectId)

      if (!place || place.github.length === 0) return stageMessage(NO_GITHUB, t.muted)

      const github: GitHubPlace = { on: place.on, cwd: place.root, owners: place.owners, repositories: place.github }
      const pageKey = `${item.environmentId}:${projectId}:${link.target}`
      const page = this.pulls.get(pageKey) ?? new AttentionPullPage()

      this.pulls.set(pageKey, page)
      this.loadPull(page, github, repo, pullNumber)

      if (page.section === "changes") loadPullPatch(this.cx, this.github, github, repo, pullNumber, page)

      const detail = page.value?.detail ?? null
      const fallbackAgent = detail ? pullAgent(group, page.value?.isCrossRepository ? "" : detail.head, null) : null

      const { comments, lines } = pullReviewUi({
        t,
        cx: this.cx,
        state,
        group,
        detail,
        url: link.target,
        repository: repo,
        github: this.github,
        place: github,
        page,
        reviews: this.reviews,
        fallbackAgent,
        openSessionKey: null,
        onShowChanges: () => loadPullPatch(this.cx, this.github, github, repo, pullNumber, page),
      })

      return pullView(t, {
        now,
        url: link.target,
        number: pullNumber,
        state: detail?.state ?? "open",
        detail,
        notice: page.notice,
        step: null,
        follow: null,
        refused: null,
        startAgent: null,
        section: page.section,
        patch: page.patch ?? READING_PATCH,
        lines,
        comments,
        width: this.pullWidth,
        edge: null,
        resize: (w, cx) => {
          const room = w / Number(settings().zoom ?? 1)

          if (Math.abs(room - this.pullWidth) < 1) return

          this.pullWidth = room
          cx.notify()
        },
        select: (section, cx) => {
          page.section = section

          if (section === "changes") loadPullPatch(this.cx, this.github, github, repo, pullNumber, page)

          cx.notify()
        },
        refresh: (cx) => {
          page.value = null
          page.notice = ""
          page.patch = null
          this.loadPull(page, github, repo, pullNumber)
          cx.notify()
        },
      })
    }

    if (link.kind === "issue") {
      const ref = resolveIssueLink(knownIssues, feedIssues, item.environmentId, projectId, link)

      if (ref !== null) return openIssueViewer(ref)

      const listKey = `${item.environmentId}:${projectId}`

      if (!this.fetchedLists.has(listKey)) {
        this.ensureProjectIssuesLoaded(item.environmentId, projectId)

        return stageMessage("Loading issue…", t.muted)
      }

      return stageMessage(`Cannot find ${link.name}.`, t.muted)
    }

    return div()
  }
}

export interface HeaderStatusProps {
  readonly open: OpenThing | null
  readonly said: string | null
  readonly environmentId: string
  readonly projectId: string
  readonly pulls: readonly PullRow[]
  readonly issues: readonly VibestIssue[]
  readonly feedIssues: readonly IssueUpdate[]
  readonly pullLookup: (url: string) => PullDetail | null
  readonly issueLookup: (issueId: string) => VibestIssue | null
  onClose(cx: Context): void
}

const openLinkIcon = (t: Theme, props: HeaderStatusProps, link: AttentionLink): Element => {
  if (link.kind === "pull" && link.repository !== undefined && link.number !== undefined) {
    const repo = link.repository.toLowerCase()
    const known = props.pulls.find((row) => row.number === link.number && row.repository.toLowerCase() === repo)
    const pullState = known?.state ?? props.pullLookup(link.target)?.state

    if (pullState !== undefined)
      return svg(icon("pull-request")).size(INLINE_ICON).flex_none().text_color(pullToneColor(t, pullState))
  }

  if (link.kind === "issue") {
    const ref = resolveIssueLink(props.issues, props.feedIssues, props.environmentId, props.projectId, link)
    const found = ref ? props.issueLookup(ref.issueId) : null

    if (found) return issueStatusIcon(t, found.status, INLINE_ICON)
  }

  return svg(icon(linkIconName(link.kind)))
    .size(INLINE_ICON)
    .flex_none()
    .text_color(t.muted)
}

export const headerStatus = (t: Theme, props: HeaderStatusProps): Element => {
  const right = h_flex().flex_1().min_w(0).justify_end().items_center().gap(INLINE_GAP_TIGHT)

  if (props.open !== null) {
    const { target } = props.open
    let glyph: Element
    let name: string
    let externalUrl: string | null = null

    if (target.kind === "issue") {
      const found = props.issueLookup(target.issue.issueId)

      glyph = found
        ? issueStatusIcon(t, found.status, INLINE_ICON)
        : svg(icon("circle-check")).size(INLINE_ICON).flex_none().text_color(t.muted)
      name = `I-${target.issue.number}`
    } else {
      glyph = openLinkIcon(t, props, target.link)
      const loaded = target.link.kind === "pull" ? props.pullLookup(target.link.target) : null

      name =
        loaded !== null && target.link.number !== undefined
          ? `#${target.link.number} ${loaded.title}`
          : linkDisplayName(target.link, props.pulls, props.issues, props.feedIssues)

      if (target.link.kind === "pull") externalUrl = target.link.target
    }

    return right
      .child(
        h_flex()
          .flex_initial()
          .min_w(0)
          .gap(6)
          .items_center()
          .child(glyph)
          .child(div().min_w(0).truncate().text_size(META).font_medium().text_color(t.foreground).child(name)),
      )
      .when(externalUrl !== null, (el) =>
        el.child(
          inlineIconButton(t, "attention-open-external", "external-link", "Open in browser", (cx) =>
            cx.open_url(externalUrl!),
          ).tooltip("Open in browser"),
        ),
      )
      .child(
        inlineIconButton(t, "attention-close-thing", "x", "Close", (cx) => props.onClose(cx)).tooltip("Close  Esc"),
      )
  }

  if (props.said !== null) {
    return right.child(
      h_flex()
        .id("attention-said")
        .flex_initial()
        .min_w(0)
        .gap(INLINE_GAP_TIGHT)
        .items_center()
        .child(svg(icon("check")).size(INLINE_ICON).flex_none().text_color(t.done))
        .child(div().min_w(0).truncate().text_size(META).text_color(t.done).child(props.said)),
    )
  }

  return right
}

export interface StageViewProps {
  readonly open: OpenThing
  readonly stageHeight: number
  readonly content: Element
  readonly links: readonly AttentionLink[]
  readonly pulls: readonly PullRow[]
  readonly issues: readonly VibestIssue[]
  readonly feedIssues: readonly IssueUpdate[]
  readonly lead: Element
  readonly askerName: string
  readonly title: string
  readonly preview: string
  readonly drafted: boolean
  readonly questionBody: Element
  thumbPath(link: AttentionLink): string | null
  onSelectLink(link: AttentionLink, cx: Context): void
  onToggleCard(cx: Context): void
  onStageResize(height: number, cx: Context): void
}

const thumbnailStrip = (t: Theme, props: StageViewProps): Element => {
  const active: OpenTarget = props.open.target

  const thumbs = props.links.map((link, index) => {
    const isOpen = matchesTargetLink(active, link)
    const label = linkDisplayName(link, props.pulls, props.issues, props.feedIssues)
    const cachedImage = link.kind === "picture" ? props.thumbPath(link) : null

    const inner =
      cachedImage !== null
        ? image(cachedImage)
            .max_w(THUMB_INNER_W)
            .max_h(THUMB_INNER_H)
            .when(!isOpen, (el) => el.opacity(0.5))
        : svg(icon(linkIconName(link.kind)))
            .size(CHROME_ICON)
            .flex_none()
            .text_color(isOpen ? t.foreground : t.muted)

    return button(`attention-thumb-${index}`, label)
      .selected(isOpen)
      .tooltip(label)
      .w(THUMB_W)
      .h(THUMB_H)
      .flex_none()
      .items_center()
      .justify_center()
      .rounded(RADIUS)
      .border(isOpen ? 2 : 1)
      .border_color(isOpen ? t.foreground : t.border)
      .bg(t.surface)
      .overflow_hidden()
      .cursor_pointer()
      .hover((el) => el.border_color(t.foreground))
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
      .on_click((_e, cx) => {
        cx.stop_propagation()
        props.onSelectLink(link, cx)
      })
      .child(inner)
  })

  return h_flex()
    .id("attention-switch")
    .flex_none()
    .flex_wrap()
    .justify_center()
    .gap(INLINE_GAP)
    .p(6)
    .rounded(12)
    .border(1)
    .border_color(t.border)
    .bg(t.popover)
    .shadow_md()
    .children(thumbs)
}

const bottomCard = (t: Theme, props: StageViewProps): Element => {
  const { unfolded } = props.open
  const foldedText = props.preview || props.title
  const handleLabel = unfolded ? `Fold ${props.askerName}` : foldedText
  const cardMaxH = Math.max(HANDLE_H, Math.floor(props.stageHeight * 0.8))
  const bodyMaxH = Math.max(80, cardMaxH - HANDLE_H)

  const handle = button("attention-card-handle", handleLabel)
    .w_full()
    .h(HANDLE_H)
    .flex_none()
    .px(16)
    .gap(INLINE_GAP)
    .items_center()
    .cursor_pointer()
    .hover((el) => el.bg(t.hover))
    .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
    .on_click((_e, cx) => {
      cx.stop_propagation()
      props.onToggleCard(cx)
    })
    .child(props.lead)
    .child(
      div()
        .flex_1()
        .min_w(0)
        .truncate()
        .text_size(BODY)
        .when(unfolded, (el) => el.font_medium())
        .text_color(t.foreground)
        .child(unfolded ? props.askerName : foldedText),
    )
    .when(props.drafted, (el) => el.child(div().flex_none().text_size(META).text_color(t.muted).child("Draft")))
    .child(
      svg(icon(unfolded ? "chevron-down" : "chevron-up"))
        .size(INLINE_ICON)
        .flex_none()
        .text_color(t.muted),
    )

  return v_flex()
    .id("attention-card")
    .w_full()
    .max_w(CARD_MAX_W)
    .max_h(cardMaxH)
    .flex_none()
    .rounded(PAGE_CARD_RADIUS)
    .border(1)
    .border_color(t.border)
    .bg(t.popover)
    .shadow_lg()
    .overflow_hidden()
    .child(handle)
    .when(unfolded, (el) =>
      el.child(
        v_flex()
          .id("attention-card-body")
          .w_full()
          .max_h(bodyMaxH)
          .px(16)
          .pt(4)
          .pb(16)
          .overflow_y_scrollbar()
          .child(props.questionBody),
      ),
    )
}

export const stageView = (t: Theme, props: StageViewProps): Element => {
  const showThumbs =
    !props.open.unfolded &&
    props.links.length >= 2 &&
    props.links.some((link) => matchesTargetLink(props.open.target, link))

  return v_flex()
    .id("attention-stage")
    .w_full()
    .flex_1()
    .min_h(0)
    .border_t(1)
    .border_color(t.border)
    .on_size_change((size, cx) => props.onStageResize(size.height, cx))
    .child(v_flex().id("attention-seen").w_full().flex_1().min_h(0).overflow_hidden().child(props.content))
    .child(
      v_flex()
        .w_full()
        .flex_none()
        .px(16)
        .pt(8)
        .pb(12)
        .gap(8)
        .items_center()
        .when(showThumbs, (el) => el.child(thumbnailStrip(t, props)))
        .child(bottomCard(t, props)),
    )
}
