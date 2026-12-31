import type { Program } from "herdr"

import { HARNESSES, markPath, THINGS, type ThingId, type ThingTile } from "./icons.ts"

export interface HarnessVisual {
  readonly icon: string
  readonly tint: boolean
  readonly label: string
}

export const harnessTitle = (title: string, harness: HarnessVisual | null): string =>
  harness ? `${harness.label} · ${title}` : title

const HARNESS_INDEX = new Map<string, ThingId>()

for (const id of HARNESSES) {
  const entry: ThingTile = THINGS[id]

  HARNESS_INDEX.set(id.toLowerCase(), id)

  for (const command of entry.commands ?? []) HARNESS_INDEX.set(command.toLowerCase(), id)
}

const indexedVisual = (id: ThingId): HarnessVisual => ({
  icon: markPath(id),
  tint: true,
  label: THINGS[id].label,
})

export const harnessVisual = (harness: string, known: readonly Program[]): HarnessVisual => {
  const key = harness.trim().toLowerCase()
  const indexed = HARNESS_INDEX.get(key)

  if (indexed !== undefined) return indexedVisual(indexed)

  const matched = known.find((p) => p.key.toLowerCase() === key || p.name.toLowerCase() === key)

  if (matched) {
    const matchedIndexed = HARNESS_INDEX.get(matched.key.toLowerCase())

    if (matchedIndexed !== undefined) return indexedVisual(matchedIndexed)

    if (matched.icon) return { icon: matched.icon, tint: matched.tint, label: matched.name || harness }
  }

  return { icon: markPath("agent"), tint: true, label: harness }
}
