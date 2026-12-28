import { Input, InputState, Textarea, TextareaState } from "gpui-base"
import type { AsyncContext, Element } from "gpui-kit"

export interface WordsField {
  readonly id: string
  readonly long: boolean
  readonly words: string
  readonly placeholder: string
  write(words: string): void
}

interface Mounted {
  readonly field: { readonly input: InputState } | { readonly area: TextareaState }
  last: string
  write(words: string): void
}

const stateOf = ({ field }: Mounted): InputState | TextareaState => ("area" in field ? field.area : field.input)

export class Inputs {
  private item = ""
  private readonly mounted = new Map<string, Mounted | null>()

  constructor(
    private readonly cx: AsyncContext,
    private readonly focused: (on: boolean) => void,
  ) {}

  element(item: string, field: WordsField): Element | null {
    if (item !== this.item) {
      this.release()
      this.item = item
    }

    const known = this.mounted.get(field.id)

    if (known === undefined) this.mount(field)

    if (!known) return null

    known.write = field.write

    if (known.last !== field.words) {
      known.last = field.words
      this.cx.spawn(async (task) => {
        await task.sleep(0)

        if (this.mounted.get(field.id) === known) stateOf(known).set_value(known.last)
      })
    }

    return "area" in known.field ? Textarea.new(known.field.area) : Input.new(known.field.input)
  }

  private mount({ id, long, words, placeholder, write }: WordsField): void {
    this.mounted.set(id, null)
    this.cx.spawn(async (task) => {
      await task.sleep(0)

      if (this.mounted.get(id) !== null) return

      const options = { value: words, placeholder }

      const mounted: Mounted = {
        field: long ? { area: TextareaState.new(options) } : { input: InputState.new(options) },
        last: words,
        write,
      }

      const state = stateOf(mounted)

      state.on("change", (_e, cx) => {
        mounted.last = state.value()
        mounted.write(mounted.last)
        cx.notify()
      })
      state.on("focus", () => this.focused(true))
      state.on("blur", () => this.focused(false))
      this.mounted.set(id, mounted)
      task.notify()
    })
  }

  release(): void {
    if (this.mounted.size > 0) this.focused(false)

    for (const known of this.mounted.values()) if (known) stateOf(known).release()

    this.mounted.clear()
  }
}
