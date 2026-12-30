import type { HostOption } from "@vibest/state/folder-chooser"
import { ScrollHandle } from "gpui-base"
import type { AsyncContext, Context, FocusHandle, KeyEvent } from "gpui-kit"

import { hostIndex, hostMenuKeyAction, initialHostMark } from "./hosts.ts"

export const HOST_MENU_CONTEXT = "VibestHostMenu"
export const HOST_MENU_CLOSE_ACTION = "vibest-add-project.close-host-menu"

export class HostMenu {
  readonly buttonHandle: FocusHandle
  readonly menuHandle: FocusHandle
  readonly scroll: ScrollHandle
  open = false
  mark: string | null = null
  private pendingScroll: string | null = null

  constructor(cx: AsyncContext) {
    this.buttonHandle = cx.focus_handle()
    this.menuHandle = cx.focus_handle()
    this.scroll = ScrollHandle.new()
  }

  bindKeys(cx: AsyncContext): void {
    cx.bind_keys([
      { keystroke: "tab", action: HOST_MENU_CLOSE_ACTION, context: HOST_MENU_CONTEXT },
      { keystroke: "shift-tab", action: HOST_MENU_CLOSE_ACTION, context: HOST_MENU_CONTEXT },
    ])
  }

  release(): void {
    this.buttonHandle.release()
    this.menuHandle.release()
    this.scroll.release()
  }

  reset(): void {
    this.open = false
    this.mark = null
    this.pendingScroll = null
  }

  openWith(hosts: readonly HostOption[], selectedHostId: string, disabled: boolean, cx: Context): void {
    if (disabled || hosts.length <= 1) return

    this.open = true
    this.mark = initialHostMark(hosts, selectedHostId)
    this.pendingScroll = this.mark
    cx.notify()
  }

  close(cx: Context): void {
    if (!this.open && this.mark === null) return

    this.reset()
    cx.notify()
  }

  hover(hostId: string | null, cx: Context): void {
    if (!this.open || hostId === null || this.mark === hostId) return

    this.mark = hostId
    cx.notify()
  }

  onButtonKeyDown(
    event: KeyEvent,
    hosts: readonly HostOption[],
    selectedHostId: string,
    disabled: boolean,
    cx: Context,
  ): void {
    if (disabled) return

    if (event.key === "down" || event.key === "up") {
      cx.stop_propagation()
      this.openWith(hosts, selectedHostId, disabled, cx)
    }
  }

  onMenuKeyDown(
    event: KeyEvent,
    hosts: readonly HostOption[],
    onPick: (host: HostOption, cx: Context) => void,
    cx: Context,
  ): void {
    if (!this.open) return

    const action = hostMenuKeyAction(hosts, this.mark, event)

    if (action.kind === "ignore") return

    cx.stop_propagation()

    if (action.kind === "close") {
      this.close(cx)

      if (action.focusTrigger) this.buttonHandle.focus()

      return
    }

    if (action.kind === "mark") {
      this.mark = action.hostId
      this.pendingScroll = action.hostId
      cx.notify()

      return
    }

    if (action.kind === "pick") onPick(action.host, cx)
  }

  sync(hosts: readonly HostOption[]): void {
    if (hosts.length <= 1 && this.open) this.reset()

    if (this.pendingScroll !== null) {
      const idx = hostIndex(hosts, this.pendingScroll)

      if (idx >= 0) this.scroll.scroll_to_item(idx)

      this.pendingScroll = null
    }
  }
}
