const STYLE = new RegExp(String.raw`\u001b\[[\d;]*m|\*\*`, "g")

export const plain = (text: string | undefined) => text?.replace(STYLE, "")

export const PRINTED = /<local-command-std(?:out|err)>([^]*?)<\/local-command-std/

export const PRINTED_MS = 1000

export const MODEL_SET = /^Set model to/

export const EFFORT_SET = /^Set effort level to (\w+)/

const EFFORT_KEPT = /^(Couldn't|Not applied|Effort isn't)/

export const effortAfter = (text: string | undefined, before: string | null) =>
  text !== undefined && EFFORT_KEPT.test(text) ? before : (EFFORT_SET.exec(text ?? "")?.[1] ?? null)

export interface Change {
  readonly kind: string
  readonly to: string
  readonly heard: () => void
  running: boolean
  made: boolean
  text: string | undefined
}
