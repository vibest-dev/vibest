import type { Selection } from "@vibest/state/changes"
import {
  cancelWriting,
  chooseReviewAgent,
  type Comment,
  type CommentAgentLabel,
  commentAgentName,
  type CommentAgentOption,
  commentAgentOptions,
  commentCopyText,
  editComment,
  followSeen,
  forgetSentGone,
  isSeen,
  keepWriting,
  markSent,
  NO_REVIEW,
  type Place,
  removeComment,
  resolveReviewAgent,
  type Review,
  type Seen,
  startWriting,
  toggleSeen,
  writeText,
} from "@vibest/state/comments"
import { sessionKey, type VibestSession, type VibestState } from "@vibest/state/vibest-model"
import type { TextareaState } from "gpui-base"
import type { Context } from "gpui-kit"

const WORDS_ROWS = 8

export interface PlacedComment {
  readonly comment: Comment
  readonly place: Place | null
}

export interface CommentsUi {
  readonly comments: readonly PlacedComment[]
  readonly writing: PlacedComment | null
  readonly showEditorInBar: boolean
  readonly copied: boolean
  readonly words: TextareaState
  readonly unfolded: boolean
  readonly agentsOpen: boolean
  readonly agent: CommentAgentLabel | null
  readonly agentOptions: readonly CommentAgentOption[]
  readonly sending: boolean
  readonly unfold: (cx: Context) => void
  readonly setAgentsOpen: (open: boolean, cx: Context) => void
  readonly chooseAgent: (key: string, cx: Context) => void
  readonly open: (comment: Comment, cx: Context) => void
  readonly edit: (id: number, cx: Context) => void
  readonly remove: (id: number, cx: Context) => void
  readonly copy: (cx: Context) => void
  readonly keep: (cx: Context) => void
  readonly cancel: (cx: Context) => void
  readonly send: (cx: Context) => void
}

export interface LineRowHit {
  readonly row: number
  readonly place: Place | null
}

export interface CommentLineMarks {
  readonly marked: number | null
  readonly notes: ReadonlyMap<number, readonly PlacedComment[]>
}

export interface LineSource {
  readonly rowOf: (comment: Comment) => LineRowHit | null
  readonly createAt: (index: number) => Comment | null
}

export interface BuildCommentsUiOptions {
  readonly state: VibestState
  readonly sessions: readonly VibestSession[]
  readonly fallbackAgent: VibestSession | null
  readonly openSessionKey: string | null
  readonly placeOf: (comment: Comment) => Place | null
  readonly showEditorInBar?: boolean
  readonly onOpen: (comment: Comment, cx: Context) => void
  readonly onEdit?: (id: number, cx: Context) => void
  readonly onSend: (agent: VibestSession, cx: Context) => void
  readonly now?: number
}

export class ReviewController {
  readonly words: TextareaState
  private readonly store: Map<string, Review>
  unfolded = false
  agentsOpen = false
  sending = false
  copied = false
  private copyOverride: string | null = null
  private activeKey: string | null = null

  constructor(words: TextareaState, typing: (on: boolean) => void, store: Map<string, Review> = new Map()) {
    this.store = store
    this.words = words
    this.words.set_auto_grow(2, WORDS_ROWS)
    this.words.on("change", (_e, changed) => {
      if (this.activeKey !== null) this.store.set(this.activeKey, writeText(this.review, this.words.value()))

      changed.notify()
    })
    this.words.on("submit", (e, cx) => {
      if (e.shift) return

      this.keep()
      cx.notify()
    })
    this.words.on("focus", () => typing(true))
    this.words.on("blur", () => typing(false))
  }

  release(): void {
    this.words.release()
  }

  get key(): string | null {
    return this.activeKey
  }

  get review(): Review {
    return (this.activeKey !== null && this.store.get(this.activeKey)) || NO_REVIEW
  }

  private put(review: Review): void {
    this.copied = false

    if (this.activeKey === null) return

    this.store.set(this.activeKey, review)

    if (review.writing !== null && this.words.value() !== review.writing.text) this.words.set_value(review.writing.text)
  }

  show(key: string | null): void {
    if (key === this.activeKey) return

    this.activeKey = key
    this.unfolded = false
    this.agentsOpen = false
    this.copyOverride = null
    this.put(this.review)
  }

  isSeen(file: Selection): boolean {
    return isSeen(this.review, file)
  }

  toggleSeen(file: Selection, version: string): void {
    if (this.activeKey !== null) this.store.set(this.activeKey, toggleSeen(this.review, file, version))
  }

  followSeen(judged: readonly Seen[], now: readonly Seen[]): void {
    if (this.activeKey !== null) this.store.set(this.activeKey, followSeen(this.review, judged, now))
  }

  forgetSentGone(files: ReadonlySet<string>, folder: boolean): void {
    if (this.activeKey !== null) this.store.set(this.activeKey, forgetSentGone(this.review, files, folder))
  }

  write(comment: Comment, copyOverride: string | null = null): void {
    this.copyOverride = copyOverride
    this.put(startWriting(this.review, comment))
    this.words.focus()
  }

  edit(id: number): void {
    this.copyOverride = null

    if (this.review.writing?.id !== id) this.put(editComment(this.review, id))

    this.words.focus()
  }

  keep(): readonly Comment[] {
    this.copyOverride = null
    this.put(keepWriting(this.review))

    return this.review.comments
  }

  cancel(): void {
    this.copyOverride = null
    this.put(cancelWriting(this.review))
  }

  remove(id: number): void {
    if (this.review.writing?.id === id) this.copyOverride = null

    this.put(removeComment(this.review, id))
  }

  chooseAgent(agentKey: string): void {
    this.put(chooseReviewAgent(this.review, agentKey))
  }

  sent(key: string, went: readonly Comment[]): void {
    this.store.set(key, markSent(this.store.get(key) ?? NO_REVIEW, went))
  }

  resolveAgent(sessions: readonly VibestSession[], fallback: VibestSession | null): VibestSession | null {
    return resolveReviewAgent(sessions, this.review.agent, fallback)
  }

  lineMarks(rowOf: (comment: Comment) => LineRowHit | null): CommentLineMarks {
    const { comments, writing } = this.review
    const notes = new Map<number, PlacedComment[]>()

    for (const comment of comments) {
      if (writing?.id === comment.id) continue

      const hit = rowOf(comment)

      if (hit === null) continue

      const list = notes.get(hit.row) ?? []

      list.push({ comment, place: hit.place })
      notes.set(hit.row, list)
    }

    return { marked: writing === null ? null : (rowOf(writing)?.row ?? null), notes }
  }

  pressLine(index: number, source: LineSource): boolean {
    const hadWriting = this.review.writing !== null
    const kept = this.keep()
    const existing = kept.find((each) => source.rowOf(each)?.row === index)

    if (existing !== undefined) {
      this.edit(existing.id)

      return true
    }

    const created = source.createAt(index)

    if (created === null) return hadWriting

    this.write(created)

    return true
  }

  ui(options: BuildCommentsUiOptions): CommentsUi {
    const {
      state,
      sessions,
      fallbackAgent,
      openSessionKey,
      placeOf,
      showEditorInBar = true,
      onOpen,
      onEdit,
      onSend,
      now = Date.now(),
    } = options

    const { comments, writing } = this.review
    const hasSaved = comments.length > 0
    const agent = hasSaved ? this.resolveAgent(sessions, fallbackAgent) : null
    const chosenKey = agent === null ? null : sessionKey(agent.session)

    return {
      comments: comments.map((comment) => ({ comment, place: placeOf(comment) })),
      writing: writing === null ? null : { comment: writing, place: placeOf(writing) },
      showEditorInBar,
      copied: this.copied,
      words: this.words,
      unfolded: this.unfolded,
      agentsOpen: this.agentsOpen,
      agent: agent === null ? null : commentAgentName(sessions, state, agent),
      agentOptions: hasSaved ? commentAgentOptions(sessions, state, chosenKey, openSessionKey, now) : [],
      sending: this.sending,
      unfold: (cx) => {
        this.unfolded = !this.unfolded
        cx.notify()
      },
      setAgentsOpen: (open, cx) => {
        this.agentsOpen = open
        cx.notify()
      },
      chooseAgent: (agentKey, cx) => {
        this.chooseAgent(agentKey)
        cx.notify()
      },
      open: (comment, cx) => onOpen(comment, cx),
      edit: (id, cx) => {
        if (onEdit) onEdit(id, cx)
        else {
          this.edit(id)
          cx.notify()
        }
      },
      remove: (id, cx) => {
        this.remove(id)
        cx.notify()
      },
      copy: (cx) => {
        const current = this.review.writing

        if (current === null) return

        const text = current.id === 0 && this.copyOverride !== null ? this.copyOverride : commentCopyText(current)

        cx.write_to_clipboard(text)
        this.copied = true
        cx.notify()
      },
      keep: (cx) => {
        this.keep()
        cx.notify()
      },
      cancel: (cx) => {
        this.cancel()
        cx.notify()
      },
      send: (cx) => {
        if (agent !== null) onSend(agent, cx)
      },
    }
  }
}
