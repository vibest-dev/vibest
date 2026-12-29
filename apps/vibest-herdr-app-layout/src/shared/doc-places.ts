import { type Anchor, type Comment, commentPlaceInText, type Place } from "@vibest/state/comments"

export type FindCommentPlace = (comment: Comment, rawText: string, markdown: string | null) => Place | null

export class DocumentPlaces {
  private rawText: string | null = null
  private markdown: string | null = null
  private readonly cache = new Map<Anchor, Place | null>()
  private readonly find: FindCommentPlace

  constructor(find: FindCommentPlace = commentPlaceInText) {
    this.find = find
  }

  sync(rawText: string | null, markdown: string | null): void {
    if (this.rawText === rawText && this.markdown === markdown) return

    this.rawText = rawText
    this.markdown = markdown
    this.cache.clear()
  }

  clear(): void {
    this.rawText = null
    this.markdown = null
    this.cache.clear()
  }

  placeOf(comment: Comment): Place | null {
    if (this.rawText === null) return null

    const { anchor } = comment

    if (this.cache.has(anchor)) return this.cache.get(anchor) ?? null

    const place = this.find(comment, this.rawText, this.markdown)

    this.cache.set(anchor, place)

    return place
  }
}
