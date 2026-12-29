import type { Selection } from "@vibest/state/changes"
import {
  cancelWriting,
  type Comment,
  commentOn,
  commentPlace,
  followSeen,
  isSeen,
  keepWriting,
  type Line,
  NO_REVIEW,
  type Review,
  type Seen,
  startWriting,
  toggleSeen,
  withoutSent,
  writeText,
} from "@vibest/state/comments"
import type { TextareaState } from "gpui-base"

import type { LineMarks } from "../../shared/diff-view.ts"

const WORDS_ROWS = 8

const reviews = new Map<string, Review>()

export const seenIn = (key: string): readonly Seen[] => (reviews.get(key) ?? NO_REVIEW).seen

export interface ShownFile {
  readonly file: Selection
  readonly lines: readonly string[]
}

interface Placed {
  readonly line: Line | null
  readonly row: number | null
}

export class Commenting {
  unfolded = false
  sending = false
  copied = false
  private key: string | null = null
  private shown: ShownFile | null = null
  private readonly places = new Map<Line, Placed>()

  constructor(
    readonly words: TextareaState,
    typing: (on: boolean) => void,
  ) {
    this.words.set_auto_grow(2, WORDS_ROWS)
    this.words.on("change", () => {
      if (this.key !== null) reviews.set(this.key, writeText(this.review, this.words.value()))
    })
    this.words.on("submit", (e, cx) => {
      if (e.shift) return
      this.keep()
      cx.notify()
    })
    this.words.on("focus", () => typing(true))
    this.words.on("blur", () => typing(false))
  }

  get review(): Review {
    return (this.key !== null && reviews.get(this.key)) || NO_REVIEW
  }

  private put(review: Review): void {
    this.copied = false

    if (this.key === null) return

    reviews.set(this.key, review)

    if (review.writing !== null && this.words.value() !== review.writing.comment.text)
      this.words.set_value(review.writing.comment.text)
  }

  show(key: string | null): void {
    if (key === this.key) return

    this.key = key
    this.unfolded = false
    this.put(this.review)
  }

  isSeen(file: Selection): boolean {
    return isSeen(this.review, file)
  }

  toggleSeen(file: Selection, version: string): void {
    if (this.key !== null) reviews.set(this.key, toggleSeen(this.review, file, version))
  }

  followSeen(judged: readonly Seen[], now: readonly Seen[]): void {
    if (this.key !== null) reviews.set(this.key, followSeen(this.review, judged, now))
  }

  look(shown: ShownFile | null): void {
    this.shown = shown
    this.places.clear()
  }

  place(comment: Comment): Placed {
    const known = this.places.get(comment.line)

    if (known !== undefined) return known

    const placed = this.find(comment)

    this.places.set(comment.line, placed)

    return placed
  }

  private find(comment: Comment): Placed {
    const { shown } = this

    if (shown === null || shown.lines.length === 0 || shown.file.path !== comment.file.path)
      return { line: comment.line, row: null }

    const { group } = shown.file

    return (
      commentPlace(comment, [{ group, lines: shown.lines }]) ?? {
        line: group === comment.file.group ? null : comment.line,
        row: null,
      }
    )
  }

  marks(): LineMarks {
    const { comments, writing } = this.review
    const notes = new Map<number, string[]>()

    for (const comment of comments) {
      const { row } = this.place(comment)

      if (row !== null && comment !== writing?.before) notes.set(row, [...(notes.get(row) ?? []), comment.text])
    }

    return { marked: writing && this.place(writing.comment).row, notes }
  }

  press(index: number): void {
    const { shown } = this

    if (shown === null) return

    const comment =
      this.keep().find((each) => this.place(each).row === index) ?? commentOn(shown.file, shown.lines, index)

    if (comment !== null) this.write(comment)
  }

  write(comment: Comment): void {
    if (this.review.writing?.before !== comment) this.put(startWriting(this.review, comment))

    this.words.focus()
  }

  keep(): readonly Comment[] {
    this.put(keepWriting(this.review))

    return this.review.comments
  }

  cancel(): void {
    this.put(cancelWriting(this.review))
  }

  went(key: string, comments: readonly Comment[]): void {
    reviews.set(key, withoutSent(reviews.get(key) ?? NO_REVIEW, comments))
  }
}
