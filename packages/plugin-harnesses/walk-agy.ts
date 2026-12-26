// @ts-nocheck
/* oxlint-disable */
import fs from "node:fs"

import { inTurns as turnsBefore } from "../core/src/session/turns-before.ts"
import { inTurns as turnsNow } from "../core/src/session/transcript-turns.ts"
import * as before from "./src/agy-before.ts"
import * as now from "./src/agy-transcript.ts"

const rows = fs.readFileSync("test/fixtures/agy-session.jsonl", "utf8").split("\n").filter(Boolean)
const lines = rows.map((text, n) => ({ ref: "key:" + n, text }))
const steps = rows.map((text) => JSON.parse(text))
const at = (n) => Date.parse(steps[n].created_at)
const prompts = steps.flatMap(({ type }, n) => (type === "USER_INPUT" ? [n] : []))

const executions = (close) =>
  prompts.map((n, i) => {
    const next = prompts[i + 1]
    const last = at((next ?? steps.length) - 1)
    const isClose = close && next !== undefined && at(next) - last <= 1000

    return { executionId: i + 1, allocatedAt: at(n) + 200, endedAt: isClose ? at(next) + 50 : Math.max(last, at(n)) + 700, outcome: "completed", failure: null }
  })

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

const read = (kit, inTurns, turns) => {
  const messagesIn = (from) => kit.agyTranscript(lines.slice(from).map((line) => kit.agyLine(line, true))).messages
  const known = (messages) => {
    const since = messages.find((m) => m.metadata.time !== undefined)?.metadata.time
    return turns.filter(({ endedAt }) => endedAt >= since - 999)
  }
  const all = messagesIn(0)
  const list = inTurns(all, known(all))
  const alone = list.map((m) => {
    const two = messagesIn(Number(m.id.slice(4))).slice(0, 2)
    return inTurns(two, known(two))[0]
  })

  return { list, alone }
}

for (const close of [false, true]) {
  const turns = executions(close)
  const old = read(before, turnsBefore, turns)
  const new_ = read(now, turnsNow, turns)
  const outline = ({ id, role, metadata, parts }) => [id, role, metadata.time, metadata.executionId, parts.map((p) => [p.type, p.text, p.state, p.toolCallId])]
  const facts = ({ list, alone }) => ({
    aloneAsInTheList: list.filter((m, n) => same(m, alone[n])).length,
    sameTimeAlone: list.filter((m, n) => m.metadata.time === alone[n].metadata.time).length,
    sameTurnAlone: list.filter((m, n) => m.metadata.executionId === alone[n].metadata.executionId).length,
  })
  console.log(JSON.stringify({ turns: close ? "close" : "ordinary", count: turns.length, messages: old.list.length, listSameOrderTimeTurnAndParts: same(old.list.map(outline), new_.list.map(outline)), before: facts(old), now: facts(new_) }))
  if (!close) {
    const took = ({ list }) => list.flatMap((m) => m.parts.flatMap((p) => (p.type === "dynamic-tool" ? [p.callProviderMetadata.vibest.endedAt - p.callProviderMetadata.vibest.startedAt] : [])))
    console.log(JSON.stringify({ tookBefore: took(old), tookNow: took(new_) }))
    console.log(new_.list.map((m) => m.metadata.executionId + " " + m.role + " " + new Date(m.metadata.time).toISOString()).join("\n"))
  }
}
