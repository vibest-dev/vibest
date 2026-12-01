import { Editor } from "gpui-base"
import { type Context, div, type Element, View } from "gpui-kit"
import { checking, readTextFile } from "herdr"

import { editorState, type Loaded } from "../../shared/file-editor.ts"
import { shownFile } from "../../shared/file-view.ts"
import { TEXT } from "../../shared/text-size.ts"
import { themeColors } from "../../shared/theme-colors.ts"

export default class FileView extends View {
  key = ""
  loaded: Loaded = { state: null, message: "Open a file from Files" }

  close(): void {
    this.loaded.state?.release()
  }

  load(path: string, on: string | null, cx: Context): void {
    const loaded: Loaded = { state: null, message: "Loading file…" }

    this.loaded.state?.release()
    this.loaded = loaded
    cx.spawn(async (spawned) => {
      try {
        const text = await readTextFile(path, { on })

        if (this.loaded !== loaded) return

        if (text === null) loaded.message = "This file is no longer available"
        else if (text.includes("\0")) loaded.message = "Binary file · no text preview"
        else loaded.state = editorState(path, text)
      } catch {
        loaded.message = "Cannot preview this file (binary, too large, or unreadable)"
      } finally {
        spawned.notify()
      }
    })
  }

  render(cx: Context): Element {
    const t = themeColors()
    const file = shownFile()
    const key = file ? `${file.machine}:${file.path}` : ""

    if (key !== this.key && !checking()) {
      this.key = key

      if (file) this.load(file.path, file.on, cx)
    }

    return div()
      .id("vibest-file-view")
      .size_full()
      .min_h(0)
      .overflow_hidden()
      .rounded(8)
      .bg(t.background)
      .text_size(TEXT())
      .text_color(t.dim)
      .child(this.loaded.state ? Editor.new(this.loaded.state).size_full() : div().p(8).child(this.loaded.message))
  }
}
