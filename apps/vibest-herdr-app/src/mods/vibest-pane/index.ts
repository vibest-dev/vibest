import { div, type Element, View } from "gpui-kit"
import { home, panes, props } from "herdr"

import { paneHeader } from "../../shared/pane-header.ts"
import { themeColors } from "../../shared/theme-colors.ts"

export default class PaneHeader extends View {
  render(): Element {
    const p = panes().find((pane) => pane.pane === props()?.pane)

    return p ? paneHeader(themeColors(), p, home()) : div()
  }
}
