import { unwrapped } from "../session/replies.ts"
import type { RecordEntry } from "../session/sql-reads.ts"

export const HANDOFF_INPUT_LIMIT = 60_000

export interface HandoffRecord {
  readonly id: string
  readonly agent: string
  readonly from: string
  readonly by: string
  readonly interrupted: boolean
  readonly resumed: boolean
  readonly task: string | undefined
  readonly issues: ReadonlyArray<{ readonly ref: string; readonly title: string }>
  readonly entries: ReadonlyArray<RecordEntry>
  readonly moved?: string | undefined
}

export const carrierLabel = (choice: {
  readonly harness: string
  readonly provider: string | null
  readonly model: string | null
}) =>
  [
    choice.harness,
    ...(choice.provider === null ? [] : [`provider ${choice.provider}`]),
    ...(choice.model === null ? [] : [`model ${choice.model}`]),
  ].join(" ")

const when = (at: number) => new Date(at).toISOString()

const line = (entry: RecordEntry) => {
  switch (entry.kind) {
    case "received":
      return `[${when(entry.at)}] received from ${entry.from}:\n${unwrapped(entry.content)}`
    case "sent":
      return `[${when(entry.at)}] sent to session ${entry.to}:\n${unwrapped(entry.content)}`
    case "execution":
      return [
        `[${when(entry.at)}] execution ${entry.id} ended ${entry.outcome}`,
        ...(entry.failure === null ? [] : [`failure: ${entry.failure}`]),
        ...(entry.reply === null || entry.reply === "" ? [] : [`reply:\n${entry.reply}`]),
      ].join("\n")
  }
}

export const handoffInput = (record: HandoffRecord, limit = HANDOFF_INPUT_LIMIT) => {
  const head = [
    record.resumed
      ? `This vibest session (${record.id}, agent ${record.agent}) is handed back to you from ${record.from} by ${record.by}; you resume your own conversation. What happened since you left it, from vibest's records, follows in time order.`
      : `This vibest session (${record.id}, agent ${record.agent}) is handed over to you from ${record.from} by ${record.by}. You continue it: the same session id, worktree, issues and links. Its record from vibest follows: the first task, the issues it is on, and every message it received and sent and every execution's reply or failure, in time order. The previous harness's own history (its tool calls and their results, files it read, its reasoning and todos) did not come along.`,
    ...(record.interrupted ? [`Its execution in progress was interrupted by the handoff.`] : []),
    record.moved === undefined
      ? `The worktree holds the changes ${record.from} left: run git status and git diff before you continue.`
      : `It moved here from ${record.moved}: the worktree starts from the commit vibest recorded when the session started, and changes not committed on ${record.moved} did not come along. Check what is missing before you continue.`,
  ].join(" ")

  const fixed = [
    ...(record.resumed || record.task === undefined ? [] : [`First task:\n${unwrapped(record.task)}`]),
    ...(record.resumed || record.issues.length === 0
      ? []
      : [`Issues it is on:\n${record.issues.map((issue) => `- ${issue.ref}: ${issue.title}`).join("\n")}`]),
  ]

  const lines = record.entries.map(line)
  const room = limit - [head, ...fixed].join("\n\n").length
  let kept = lines.length
  let size = 0

  while (kept > 0 && size + lines[kept - 1]!.length + 2 <= room) {
    size += lines[kept - 1]!.length + 2
    kept--
  }

  const cut = kept
  const shown = lines.slice(cut)

  return [
    head,
    ...fixed,
    ...(cut > 0 ? [`(The ${cut} oldest record entries were cut to keep this input short.)`] : []),
    ...(shown.length === 0 ? [] : [`Record:\n\n${shown.join("\n\n")}`]),
  ].join("\n\n")
}
