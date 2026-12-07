import { InputState, TextareaState } from "gpui-base"
import { type AsyncContext, type Context, type Element, View } from "gpui-kit"
import { checking, home, panes } from "herdr"

import { composerTall } from "../../shared/composer.ts"
import { markRepliesRead, readReplies, sessionKey } from "../../shared/feed-view.ts"
import { findNode } from "../../shared/layout-tree.ts"
import { liveLayout } from "../../shared/live-layout.ts"
import { projectGroups } from "../../shared/project-groups.ts"
import { focusedProjectTarget } from "../../shared/project-tabs-store.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import { LOCAL, type VibestSession } from "../../shared/vibest-model.ts"
import { sendMessage, SharedVibestState, TurnReplies } from "../../shared/vibest-source.ts"
import { type FeedUi, feedView } from "./view.ts"

export default class Feed extends View implements FeedUi {
  feed: SharedVibestState
  replies: TurnReplies
  input: TextareaState
  search: InputState
  query = ""
  open: Set<string>
  openRuns: Set<string>
  sending = false
  tall = false
  read: Set<string>
  readKey: string | null
  note = ""
  cx: AsyncContext

  init(_props: Record<string, never>, cx: AsyncContext): void {
    this.feed = new SharedVibestState()
    this.replies = new TurnReplies()
    this.open = new Set()
    this.openRuns = new Set()
    this.sending = false
    this.tall = false
    this.read = new Set()
    this.readKey = null
    this.note = ""
    this.cx = cx
    this.input = TextareaState.new({ placeholder: "Reply to this conversation…" })
    this.input.set_auto_grow(1, 6)
    this.input.on("submit", (_e, submitted) => this.send(submitted))
    this.input.on("change", (_e, changed) => {
      if (this.followInput()) changed.notify()
    })
    this.query = ""
    this.search = InputState.new({ placeholder: "Search replies…" })
    this.search.on("change", (_e, changed) => {
      this.query = this.search.value()
      changed.notify()
    })
  }

  session(): VibestSession | null {
    const state = this.feed.state

    return focusedProjectTarget(projectGroups(state), state.sessions, panes())?.session ?? null
  }

  followInput(): boolean {
    const tall = composerTall(this.input.value())
    const flipped = tall !== this.tall

    this.tall = tall

    return flipped
  }

  readOf(key: string | null): Set<string> {
    if (key !== this.readKey) {
      this.readKey = key
      this.read = new Set(key === null ? [] : readReplies(key))
    }

    return this.read
  }

  markRead(ids: readonly string[], cx: Context): void {
    const session = this.session()

    if (session !== null) {
      this.readKey = sessionKey(session)
      this.read = new Set(markRepliesRead(this.readKey, ids))
    }

    for (const id of ids) this.open.delete(id)

    cx.notify()
  }

  toggleOpen(id: string, cx: Context): void {
    if (this.open.has(id)) this.open.delete(id)
    else this.open.add(id)

    cx.notify()
  }

  clearSearch(cx: Context): void {
    this.search.set_value("")
    this.query = ""
    cx.notify()
  }

  toggleRun(key: string, cx: Context): void {
    if (this.openRuns.has(key)) this.openRuns.delete(key)
    else this.openRuns.add(key)

    cx.notify()
  }

  send(cx: Context): void {
    const session = this.session()
    const message = this.input.value().trim()

    if (session === null || message === "" || this.sending) return

    this.sending = true
    this.note = ""
    cx.notify()

    this.cx.spawn(async (task) => {
      try {
        await sendMessage(session.id, message, session.machine)
        this.input.set_value("")
        this.followInput()
      } catch {
        this.note = "Couldn't send the message"
      }

      this.sending = false
      task.notify()
    })
  }

  render(): Element {
    const session = this.session()
    const here = session !== null && session.machine === LOCAL

    if (!checking()) this.replies.follow(here ? session.id : null, this.cx)

    return feedView(
      themeColors(),
      {
        pane: session === null ? null : (panes().find((p) => p.terminal === session.terminal) ?? null),
        home: home(),
        head: findNode(liveLayout(), "terminals")?.content?.pane?.header?.height ?? 0,
        replies: this.replies.replies,
        read: this.readOf(session === null ? null : sessionKey(session)),
        open: this.open,
        openRuns: this.openRuns,
        query: this.query,
        here,
        now: Date.now(),
      },
      this,
    )
  }
}
