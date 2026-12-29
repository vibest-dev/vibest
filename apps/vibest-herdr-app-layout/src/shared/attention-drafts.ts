import type { Json } from "./attention-ui.ts"

export interface AskDraft {
  readonly kind: "ask"
  readonly data: Readonly<Record<string, Json>>
  readonly words: Readonly<Record<string, string>>
}

export interface AgentDraft {
  readonly kind: "agent"
  readonly words: Readonly<Record<string, string>>
  readonly choices: Readonly<Record<string, readonly string[]>>
}

export type SharedDraft = AskDraft | AgentDraft

export type SharedDrafts = Readonly<Record<string, SharedDraft>>

const entry = (key: string, value: SharedDraft): readonly [string, SharedDraft] => [key, value]

export const withDraft = (drafts: SharedDrafts, key: string, draft: SharedDraft | null) => {
  const kept: ReadonlyArray<readonly [string, SharedDraft]> = Object.entries(drafts).filter(([each]) => each !== key)

  if (draft === null) return key in drafts ? Object.fromEntries(kept) : drafts

  return Object.fromEntries([...kept, entry(key, draft)])
}
