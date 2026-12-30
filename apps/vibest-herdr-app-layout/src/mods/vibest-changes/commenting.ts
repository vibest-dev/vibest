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

import { type CommentLineMarks, type LineRowHit, ReviewController } from "../../shared/review-controller.ts"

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

export type { CommentLineMarks }

export class Commenting extends ReviewController {
  private shown: ShownFile | null = null
  private readonly places = new Map<string, Placed>()

  constructor(words: TextareaState, typing: (on: boolean) => void) {
    super(words, typing, reviews)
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

  private rowOf(comment: Comment): LineRowHit | null {
    const { place, row } = this.place(comment)

    return row === null ? null : { row, place }
  }

  marks(): CommentLineMarks {
    return this.lineMarks((comment) => this.rowOf(comment))
  }

  press(index: number): boolean {
    const { shown } = this

    if (shown === null) return false

    return this.pressLine(index, {
      rowOf: (comment) => this.rowOf(comment),
      createAt: (at) => commentOn(shown.file, shown.lines, at),
    })
  }
}
