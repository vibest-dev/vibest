import {
  type Comment,
  commentPlaceInDiff,
  commentPlaceInText,
  commentsMessage,
  type PullDiffLayout,
  pullDiffLayout,
  type PullFilePatch,
} from "@vibest/state/comments"
import { markdownDocument } from "@vibest/state/markdown"

const isMarkdownPath = (path: string): boolean => /\.(md|markdown|mdx)$/i.test(path)

export const sendDocumentComments = async (
  path: string,
  comments: readonly Comment[],
  read: () => Promise<string | null>,
  send: (message: string) => Promise<void>,
): Promise<string | null> => {
  const text = await read().catch((): null => null)

  if (text === null || text.includes("\0")) return "Couldn't read the file, so nothing was sent"

  const body = isMarkdownPath(path) ? markdownDocument(text).body : null
  const placed = comments.map((comment) => ({ comment, place: commentPlaceInText(comment, text, body) }))

  try {
    await send(commentsMessage({ kind: "document", path }, placed))

    return null
  } catch {
    return "Couldn't send the comments"
  }
}

export interface PullSubject {
  readonly number: number
  readonly title: string
  readonly head: string
}

export const sendPullComments = async (
  pull: PullSubject,
  comments: readonly Comment[],
  readDiff: () => Promise<string | null>,
  fallback: readonly PullFilePatch[],
  send: (message: string, fresh: PullDiffLayout | null) => Promise<void>,
): Promise<string | null> => {
  const raw = await readDiff().catch((): null => null)
  const layout = raw === null ? null : pullDiffLayout(raw)
  const files = layout ? layout.files : fallback

  const placed = comments.map((comment) => {
    if (comment.anchor.kind !== "line") return { comment, place: null }

    const { path } = comment.anchor
    const file = files.find((each) => each.path === path)

    return { comment, place: file ? commentPlaceInDiff(comment, file.lines) : null }
  })

  try {
    await send(commentsMessage({ kind: "pull", ...pull }, placed), layout)

    return null
  } catch {
    return "Couldn't send the comments"
  }
}
