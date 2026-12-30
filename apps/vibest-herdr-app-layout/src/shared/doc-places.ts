import { type Anchor, type Comment, commentPlaceInText, type Place } from "@vibest/state/comments"
import type { PanelFile } from "@vibest/state/panel-file"

export type FindCommentPlace = (comment: Comment, rawText: string, markdown: string | null) => Place | null

const fileModeKey = (file: Pick<PanelFile, "on" | "path">): string => `${file.on ?? ""}:${file.path}`

export class FileModes {
  private readonly sources = new Set<string>()

  isSource(file: Pick<PanelFile, "on" | "path"> | null): boolean {
    return file !== null && this.sources.has(fileModeKey(file))
  }

  set(file: Pick<PanelFile, "on" | "path">, source: boolean): void {
    if (source) this.sources.add(fileModeKey(file))
    else this.sources.delete(fileModeKey(file))
  }

  toggle(file: Pick<PanelFile, "on" | "path">): boolean {
    const next = !this.isSource(file)

    this.set(file, next)

    return next
  }

  clear(): void {
    this.sources.clear()
  }
}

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
