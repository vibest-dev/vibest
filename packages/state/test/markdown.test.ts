import { expect, test } from "vitest"

import { markdownDocument } from "../src/markdown.ts"

test("preview keeps the document body, while a recent card uses the front matter title or first heading", () => {
  const body = "# Build quirks\n\nUse Bun.\n---\nMore."
  expect(markdownDocument("---\nname: build-quirks\ndescription: build quirks\n---\n" + body)).toEqual({
    body,
    title: "Build quirks",
  })
  expect(markdownDocument('---\r\ntitle: "Build notes"\r\n---\r\n' + body)).toEqual({ body, title: "Build notes" })
  expect(markdownDocument(body)).toEqual({ body, title: "Build quirks" })
})
