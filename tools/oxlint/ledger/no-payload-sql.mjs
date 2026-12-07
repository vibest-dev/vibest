import { textRule } from "./shared.mjs"

export const noPayloadSql = textRule({
  matches: (text) => text.includes("json_extract"),
  exempt: ["/packages/core/src/import/"],
  message: "No query reads into a fact's payload; only the v1 import reads v1 event data.",
})
