import { InputState, TextareaState } from "gpui-base"
import { type AsyncContext, type Context, type Element, View } from "gpui-kit"
import { checking, home, panes } from "herdr"

import {
  addQuote,
  composerEmpty,
  composerTall,
  inlineQuote,
  messageWithQuotes,
  sentText,
  shownText,
  tokenSpacing,
} from "../../shared/composer.ts"
import { consumeQuoteAction, type MenuPlace, openReplySelectionMenu } from "../../shared/context-menu.ts"
import { markRepliesRead, readReplies, sessionKey } from "../../shared/feed-view.ts"
import { findNode } from "../../shared/layout-tree.ts"
import { liveLayout } from "../../shared/live-layout.ts"
import { projectGroups } from "../../shared/project-groups.ts"
import { focusedVibestSession } from "../../shared/project-tabs-store.ts"
import { stoppedSession } from "../../shared/session-ui.ts"
import { themeColors } from "../../shared/theme-colors.ts"
import type { TurnReply } from "../../shared/turn-replies.ts"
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
  selected: { readonly id: string; readonly text: string } | null = null
  quotes: readonly string[] = []
  quoteCount = 0
  carried: Readonly<Record<string, string>> = {}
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
    this.selected = null
    this.quotes = []
    this.quoteCount = 0
    this.carried = {}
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

    return (
      stoppedSession(state.sessions) ??
      focusedVibestSession(projectGroups(state), state.sessions, panes())?.session ??
      null
    )
  }

  followInput(): boolean {
    const tall = composerTall(shownText(this.input.content()))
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
      this.read = new Set(
        markRepliesRead(
          this.readKey,
          ids,
          this.replies.replies.map((reply) => reply.id),
        ),
      )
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

  select(id: string, text: string | null, end: MenuPlace | null): void {
    if (text === null) {
      if (this.selected?.id === id) this.selected = null

      return
    }

    this.selected = { id, text }
    openReplySelectionMenu(text, end)
  }

  insertQuote(text: string): void {
    this.quoteCount += 1

    const id = `quote-${this.quoteCount}`
    const quoted = inlineQuote(text)
    const token = { id, text: quoted.label, label: quoted.label }

    this.carried = { ...this.carried, [id]: quoted.text }

    this.cx.timer.after(0, (later) => {
      const range = this.input.selected_range()
      const spacing = tokenSpacing(this.input.value(), range.start, range.end)
      const start = range.start + spacing.before.length
      const end = start + token.text.length

      this.input.focus()
      this.input.set_selected_range(range)
      this.input.replace(spacing.before)
      this.input.replace_range_with_token({ start, end: start }, token)
      this.input.set_selected_range({ start: end, end })
      this.input.replace(spacing.after)
      this.followInput()
      later.notify()
    })
  }

  removeQuote(index: number, cx: Context): void {
    this.quotes = this.quotes.filter((_quoted, at) => at !== index)
    cx.notify()
  }

  quote(reply: TurnReply, cx: Context): void {
    this.quotes = addQuote(this.quotes, reply.reply)
    this.input.focus()
    cx.notify()
  }

  send(cx: Context): void {
    const session = this.session()
    const draft = { content: this.input.content(), quotes: this.quotes, carried: this.carried }
    const message = messageWithQuotes(draft.quotes, sentText(draft.content, draft.carried))

    if (session === null || message === "" || this.sending) return

    this.sending = true
    this.note = ""
    this.quotes = []
    this.carried = {}
    cx.notify()

    this.cx.timer.after(0, (cleared) => {
      this.input.set_value("")
      this.followInput()
      cleared.notify()

      cleared.spawn(async (task) => {
        const sent = await sendMessage(session.id, session.machine, message).then(
          () => true,
          () => false,
        )

        if (!sent) this.note = "Couldn't send the message"

        if (!sent && composerEmpty(this.input.value(), this.quotes)) {
          this.input.set_value(draft.content)
          this.quotes = draft.quotes
          this.carried = { ...this.carried, ...draft.carried }
          this.followInput()
        }

        this.sending = false
        task.notify()
      })
    })
  }

  render(): Element {
    const session = this.session()
    const here = session !== null && session.machine === LOCAL

    if (!checking()) {
      this.replies.follow(here ? session.id : null, this.cx)

      const quoted = consumeQuoteAction()

      if (quoted !== null) this.insertQuote(quoted)
    }

    return feedView(
      themeColors(),
      {
        pane: session === null ? null : (panes().find((p) => p.terminal === session.terminal) ?? null),
        home: home(),
        head: findNode(liveLayout(), "terminals")?.content?.pane?.header?.height ?? 0,
        replies: this.replies.replies,
        repliesFailed: this.replies.failed,
        read: this.readOf(session === null ? null : sessionKey(session)),
        open: this.open,
        openRuns: this.openRuns,
        query: this.query,
        here,
        stopped: session !== null && session.terminal === null,
        now: Date.now(),
      },
      this,
    )
  }
}
