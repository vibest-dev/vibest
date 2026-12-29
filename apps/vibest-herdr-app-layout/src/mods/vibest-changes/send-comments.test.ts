import {
  type Comment,
  commentOn,
  keepWriting,
  markSent,
  NO_REVIEW,
  startWriting,
  unsentComments,
  writeText,
} from "@vibest/state/comments"
import { expect, it } from "vitest"

import { type FileRow, rowText } from "./rows.ts"
import { sendRefusal } from "./send-comments.ts"

const row: FileRow = {
  kind: "unstaged",
  file: { path: "new.txt", status: "A", add: 1, del: 0, binary: false, fresh: true },
}

const nothing = () => Promise.resolve("")

const reading = (readFile: () => Promise<string | null>) => async () => [
  { group: row.kind, lines: (await rowText(row, { file: readFile, hash: nothing, diff: nothing })).lines },
]

const sending = async (readFile: () => Promise<string | null>, refuses = false) => {
  const comment = commentOn({ group: "unstaged", path: "new.txt" }, ["@@ -0,0 +1,1 @@", "+pear"], 1)!
  let review = keepWriting(writeText(startWriting(NO_REVIEW, comment), "Why?"))
  const written = review.comments
  const sent: string[] = []
  let left: readonly Comment[] = unsentComments(review)

  const refused = await sendRefusal("main", "/repo", written, reading(readFile), async (message) => {
    if (refuses) throw new Error("409 raw words")

    sent.push(message)
    review = markSent(review, written)
    left = unsentComments(review)
  })

  return { refused, sent: sent.length, left: left.length }
}

it("sends nothing and keeps the comments when a new file cannot be read", async () => {
  expect(await sending(() => Promise.reject(new Error("EACCES")))).toEqual({
    refused: "Couldn't read the changes, so nothing was sent",
    sent: 0,
    left: 1,
  })
})

it("says in its own words that the message did not go out", async () => {
  const read = (): Promise<string> => Promise.resolve("pear\n")

  expect(await sending(read, true)).toEqual({ refused: "Couldn't send the comments", sent: 0, left: 1 })
  expect(await sending(read)).toEqual({ refused: null, sent: 1, left: 0 })
})
