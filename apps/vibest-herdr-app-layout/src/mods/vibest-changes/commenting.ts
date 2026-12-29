import type { Selection } from "@vibest/state/changes"
import {
  type Comment,
  commentOn,
  commentPlace,
  type LinePlace,
  NO_REVIEW,
  type Review,
  type Seen,
} from "@vibest/state/comments"
import type { TextareaState } from "gpui-base"

import type { PlacedComment } from "../../shared/comments-ui.ts"
import { ReviewController } from "../../shared/review-controller.ts"

const reviews = new Map<string, Review>()

export const seenIn = (key: string): readonly Seen[] => (reviews.get(key) ?? NO_REVIEW).seen

export interface ShownFile {
  readonly file: Selection
  readonly lines: readonly string[]
}

interface Placed {
  readonly place: LinePlace | null
  readonly row: number | null
}

export interface CommentLineMarks {
  readonly marked: number | null
  readonly notes: ReadonlyMap<number, readonly PlacedComment[]>
}

export class Commenting {
  readonly controller: ReviewController
  private shown: ShownFile | null = null
  private readonly places = new Map<string, Placed>()

  constructor(words: TextareaState, typing: (on: boolean) => void) {
    this.controller = new ReviewController(words, typing, reviews)
  }

  get review(): Review {
    return this.controller.review
  }

  get copied(): boolean {
    return this.controller.copied
  }

  set copied(value: boolean) {
    this.controller.copied = value
  }

  get sending(): boolean {
    return this.controller.sending
  }

  set sending(value: boolean) {
    this.controller.sending = value
  }

  keep(): readonly Comment[] {
    return this.controller.keep()
  }

  release(): void {
    this.controller.release()
  }

  show(key: string | null): void {
    this.controller.show(key)
  }

  isSeen(file: Selection): boolean {
    return this.controller.isSeen(file)
  }

  toggleSeen(file: Selection, version: string): void {
    this.controller.toggleSeen(file, version)
  }

  followSeen(judged: readonly Seen[], now: readonly Seen[]): void {
    this.controller.followSeen(judged, now)
  }

  look(shown: ShownFile | null): void {
    this.shown = shown
    this.places.clear()
  }

  place(comment: Comment): Placed {
    if (comment.anchor.kind !== "line") return { place: null, row: null }

    const cacheKey = `${comment.id}:${comment.anchor.group ?? ""}:${comment.anchor.path}:${comment.anchor.line.side}:${comment.anchor.line.number}`
    const known = this.places.get(cacheKey)

    if (known !== undefined) return known

    const placed = this.find(comment)

    this.places.set(cacheKey, placed)

    return placed
  }

  private find(comment: Comment): Placed {
    if (comment.anchor.kind !== "line") return { place: null, row: null }

    const { shown } = this

    if (shown === null || shown.lines.length === 0 || shown.file.path !== comment.anchor.path) {
      return {
        place: { kind: "line", group: comment.anchor.group, line: comment.anchor.line, row: -1 },
        row: null,
      }
    }

    const { group } = shown.file
    const found = commentPlace(comment, [{ group, lines: shown.lines }])

    if (found !== null) return { place: found, row: found.row }

    if (group === comment.anchor.group) return { place: null, row: null }

    return {
      place: { kind: "line", group: comment.anchor.group, line: comment.anchor.line, row: -1 },
      row: null,
    }
  }

  marks(): CommentLineMarks {
    const { comments, writing } = this.review
    const notes = new Map<number, PlacedComment[]>()

    for (const comment of comments) {
      const { place, row } = this.place(comment)

      if (row === null || writing?.id === comment.id) continue

      const list = notes.get(row) ?? []

      list.push({ comment, place })
      notes.set(row, list)
    }

    return { marked: writing === null ? null : this.place(writing).row, notes }
  }

  press(index: number): void {
    const { shown } = this

    if (shown === null) return

    const kept = this.controller.keep()
    const existing = kept.find((each) => this.place(each).row === index)

    if (existing !== undefined) {
      this.controller.edit(existing.id)

      return
    }

    const created = commentOn(shown.file, shown.lines, index)

    if (created !== null) this.controller.write(created)
  }

  sent(key: string, went: readonly Comment[]): void {
    this.controller.sent(key, went)
  }
}
