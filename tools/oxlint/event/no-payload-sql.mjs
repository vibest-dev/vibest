import { textRule } from "./shared.mjs"

export const noPayloadSql = textRule({
  matches: (text) => text.includes("json_extract"),
  exempt: [],
  message: "No query reads into a fact's payload.",
})
