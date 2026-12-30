import {
  type Comment,
  commentOnDiff,
  commentPlaceInDiff,
  type LinePlace,
  pullDiffLayout,
  type PullFilePatch,
  pullLineAt,
  pullReviewKey,
  unsentComments,
} from "@vibest/state/comments"
import type { ProjectGroup } from "@vibest/state/project-groups"
import type { PullDetail } from "@vibest/state/pulls"
import type { VibestSession, VibestState } from "@vibest/state/vibest-model"
import type { AsyncContext, Context } from "gpui-kit"
import { checking, notify } from "herdr"

import { type CommentsUi, diffLinesUi } from "./comments-ui.ts"
import type { DiffLines } from "./diff-view.ts"
import type { GitHub, GitHubPlace } from "./github.ts"
import type { PullPatch, PullSection } from "./pull-view.ts"
import type { ReviewController } from "./review-controller.ts"
import { sendPullComments } from "./send-comments.ts"
import { showSession } from "./session-ui.ts"
import type { Theme } from "./theme-colors.ts"
import { sendMessage } from "./vibest-source.ts"

export interface LoadedPullPatch extends PullPatch {
  readonly files: readonly PullFilePatch[]
}

export const READING_PATCH: LoadedPullPatch = { reading: true, diff: null, files: [] }

export interface PullPatchHost {
  section: PullSection
  patch: LoadedPullPatch | null
}

export interface PullReviewOptions {
  readonly t: Theme
  readonly cx: AsyncContext
  readonly state: VibestState
  readonly group: ProjectGroup | null
  readonly detail: PullDetail | null
  readonly url: string
  readonly repository: string
  readonly github: GitHub
  readonly place: GitHubPlace
  readonly page: PullPatchHost
  readonly reviews: ReviewController
  readonly fallbackAgent: VibestSession | null
  readonly openSessionKey: string | null
  readonly now?: number
  onShowChanges?: () => void
}

export interface PullReviewResult {
  readonly comments: CommentsUi | null
  readonly lines: DiffLines | undefined
}

export const loadPullPatch = (
  cx: AsyncContext,
  github: GitHub,
  place: GitHubPlace,
  repository: string,
  number: number,
  page: PullPatchHost,
): void => {
  if (page.patch !== null || checking()) return

  page.patch = READING_PATCH
  cx.spawn(async (task) => {
    const raw = await github.diff(place, repository, number).catch(() => "")
    const layout = pullDiffLayout(raw)

    page.patch = {
      reading: false,
      diff: layout.diff.rows.length > 0 ? layout.diff : null,
      files: layout.files,
    }
    task.notify()
  })
}

const placeInFiles = (comment: Comment, files: readonly PullFilePatch[], loaded: boolean): LinePlace | null => {
  const { anchor } = comment

  if (anchor.kind !== "line") return null

  if (!loaded) return { kind: "line", group: null, line: anchor.line, row: -1 }

  const targetPath = anchor.path
  const file = files.find((each) => each.path === targetPath)

  return file ? commentPlaceInDiff(comment, file.lines) : null
}

const flatRowOf = (
  comment: Comment,
  files: readonly PullFilePatch[],
): { readonly row: number; readonly place: LinePlace } | null => {
  const { anchor } = comment

  if (anchor.kind !== "line") return null

  const targetPath = anchor.path
  const file = files.find((each) => each.path === targetPath)

  if (!file) return null

  const place = commentPlaceInDiff(comment, file.lines)

  return place === null ? null : { row: file.startRow + place.row, place }
}

export const pullReviewUi = (options: PullReviewOptions): PullReviewResult => {
  const { t, cx, state, group, detail, url, repository, github, place, page, reviews, fallbackAgent, openSessionKey } =
    options

  if (detail === null) return { comments: null, lines: undefined }

  const reviewKey = pullReviewKey(url)

  reviews.show(reviewKey)
  const loaded = page.patch !== null && !page.patch.reading
  const files = loaded ? page.patch!.files : []

  const comments = reviews.ui({
    state,
    sessions: group?.sessions ?? [],
    fallbackAgent,
    openSessionKey,
    placeOf: (comment) => placeInFiles(comment, files, loaded),
    showEditorInBar: true,
    onOpen: (_comment, clickCx) => {
      page.section = "changes"
      options.onShowChanges?.()
      clickCx.notify()
    },
    onEdit: (id, clickCx) => {
      page.section = "changes"
      options.onShowChanges?.()
      reviews.edit(id)
      clickCx.notify()
    },
    onSend: (agent: VibestSession, clickCx: Context) => {
      if (!group || reviews.sending || reviews.review.writing !== null) return

      const went = unsentComments(reviews.review)

      if (went.length === 0) return

      reviews.sending = true
      cx.spawn(async (task) => {
        const refused = await sendPullComments(
          { number: detail.number, title: detail.title, head: detail.head },
          went,
          () => github.diff(place, repository, detail.number),
          files,
          async (message, fresh) => {
            if (fresh !== null) {
              page.patch = {
                reading: false,
                diff: fresh.diff.rows.length > 0 ? fresh.diff : null,
                files: fresh.files,
              }
            }

            await sendMessage(agent.session, message)
            reviews.sent(reviewKey, went)
            showSession(agent, group)
          },
        )

        if (refused !== null) notify({ title: refused, level: "error" })

        reviews.sending = false
        task.notify()
      })
      clickCx.notify()
    },
    ...(options.now !== undefined && { now: options.now }),
  })

  if (page.section !== "changes" || !loaded || page.patch?.diff === null) return { comments, lines: undefined }

  const rowOf = (comment: Comment) => flatRowOf(comment, files)

  const createAt = (index: number): Comment | null => {
    const at = pullLineAt(files, index)

    return at === null ? null : commentOnDiff(at.file.path, at.file.lines, at.lineIndex)
  }

  const lines = diffLinesUi(t, reviews.lineMarks(rowOf), (index, clickCx) => {
    if (reviews.pressLine(index, { rowOf, createAt })) clickCx.notify()
  })

  return { comments, lines }
}
