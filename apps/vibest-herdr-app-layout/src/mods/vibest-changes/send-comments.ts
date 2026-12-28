import { type Comment, commentPlace, commentsMessage, type FileDiff } from "@vibest/state/comments"

export const sendRefusal = async (
  branch: string,
  folder: string,
  comments: readonly Comment[],
  read: (path: string) => Promise<readonly FileDiff[]>,
  send: (message: string) => Promise<void>,
): Promise<string | null> => {
  const paths = [...new Set(comments.map(({ file }) => file.path))]
  const found = await Promise.all(paths.map(async (path) => [path, await read(path)] as const)).catch((): null => null)

  if (found === null) return "Couldn't read the changes, so nothing was sent"

  const diffs = new Map(found)

  const placed = comments.map((comment) => ({
    comment,
    line: commentPlace(comment, diffs.get(comment.file.path)!)?.line ?? null,
  }))

  try {
    await send(commentsMessage(branch, folder, placed))

    return null
  } catch {
    return "Couldn't send the comments"
  }
}
