import { type AsyncContext, type Context, type Element, type FocusHandle, View } from "gpui-kit"
import { checking, closeOverlay, exec, props } from "herdr"

import { LAYOUT_VERSION } from "../../shared/layout-version.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { thisComputer } from "../../shared/this-computer.ts"
import { UPGRADE_COMMAND } from "../../shared/vibest-shell.ts"
import { SharedVibestState, vibestHome } from "../../shared/vibest-source.ts"
import { updateTitle, VibestUpdateDialogState } from "../../shared/vibest-update.ts"
import { viewState } from "../../shared/view-state.ts"
import { updateDialogView } from "./view.ts"

interface UpdateProps {
  readonly overlay?: string
  readonly token?: string
}

const given = (): UpdateProps => props() ?? {}

export default class VibestUpdateDialog extends View {
  feed: SharedVibestState
  handle: FocusHandle
  cx: AsyncContext
  dialog: VibestUpdateDialogState

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.feed = new SharedVibestState()
    this.handle = cx.focus_handle()
    this.cx = cx
    const { overlay, token } = given()

    this.dialog = new VibestUpdateDialogState({
      token: token ?? "",
      layoutVersion: LAYOUT_VERSION,
      store: {
        read: () => viewState.vibestUpdate.get(),
        write: (status) => viewState.vibestUpdate.set(status),
      },
      exec,
      homeDir: vibestHome,
      currentFeed: () => ({ note: this.feed.state.note, version: viewState.vibestdVersion.get() }),
      closeOverlay: () => {
        if (overlay) closeOverlay(overlay)
      },
      notify: () => this.cx.notify(),
      after: (ms, then) => void this.cx.timer.after(ms, () => then()),
    })

    if (overlay) {
      this.dialog.mount()
      this.handle.focus()
    }
  }

  close(): void {
    this.dialog.unmount()
    this.handle.release()
  }

  copy(cx: Context): void {
    cx.write_to_clipboard(UPGRADE_COMMAND)
    this.dialog.markCopied()
  }

  begin(): void {
    this.cx.spawn(async () => {
      await this.dialog.begin()
    })
  }

  render(): Element {
    const t = themeColors()
    const state = this.feed.state
    const version = viewState.vibestdVersion.get()
    const shown = this.dialog.sync(state.note, version, !checking())

    return updateDialogView(t, {
      handle: this.handle,
      title: updateTitle(thisComputer()),
      canWait: shown.canWait,
      running: shown.running,
      failure: shown.failure,
      copied: shown.copied,
      onUpdate: () => this.begin(),
      onLater: () => this.dialog.dismiss(true),
      onCopy: (cx) => this.copy(cx),
    })
  }
}
