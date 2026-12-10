import type { Context, Element } from "gpui-kit"

import type { Theme } from "../../shared/theme-colors.ts"

export interface Ui {
  readonly engine: string
  readonly source: string
}

export interface EngineHost {
  reply(message: string, cx: Context): void
}

export interface Mounted {
  render(t: Theme): Element
  release(): void
}

export type Parsed<Doc> = { readonly doc: Doc } | { readonly errors: readonly string[] }

export interface Engine<Doc> {
  readonly id: string
  prompt(): string
  parse(source: string): Parsed<Doc>
  mount(key: string, doc: Doc, host: EngineHost): Mounted
}

export interface Opened {
  readonly errors: readonly string[]
  readonly mounted: Mounted | null
}

export const open = <Doc>(engine: Engine<Doc>, key: string, source: string, host: EngineHost): Opened => {
  const parsed = engine.parse(source)

  return "doc" in parsed
    ? { errors: [], mounted: engine.mount(key, parsed.doc, host) }
    : { errors: parsed.errors, mounted: null }
}
